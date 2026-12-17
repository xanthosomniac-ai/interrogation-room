import json
import os
import re
from urllib.parse import urlparse
import httpx
from google import genai
from google.genai import types

CODE_EXTENSIONS = (".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".go", ".rb", ".php")
SKIP_PARTS = ("node_modules/", "dist/", "build/", ".git/", "venv/", "__pycache__/", "test")


def parse_github_url(url: str) -> tuple[str, str]:
    parsed = urlparse(url.strip())
    parts = [p for p in parsed.path.split("/") if p]
    if len(parts) < 2:
        raise ValueError("Invalid GitHub URL. Use format: https://github.com/owner/repo")
    return parts[0], parts[1].replace(".git", "")


def detect_stack(paths: list[str]) -> str:
    joined = " ".join(paths).lower()
    if "requirements.txt" in joined or "pyproject.toml" in joined:
        if any(p.endswith("main.py") or "fastapi" in p for p in paths):
            return "Python / FastAPI"
        return "Python"
    if "package.json" in joined:
        if any(p.endswith((".tsx", ".jsx")) for p in paths):
            return "JavaScript / React"
        return "Node.js / Express"
    if any(p.endswith(".go") for p in paths):
        return "Go"
    return "Mixed / Web"


def extract_snippet(lines: list[str], target_line: int, radius: int = 3) -> list[str]:
    if not lines:
        return ["01 | // Empty file"]
    clamped = max(1, min(target_line, len(lines)))
    start = max(0, clamped - 1 - radius)
    end = min(len(lines), clamped + radius)
    return [f"{i + 1:02d} | {lines[i]}" for i in range(start, end)]


def ask_gemini_for_risks(repo_name: str, stack: str, files_map: dict[str, str]) -> list[dict]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return []

    # Build a compact numbered bundle of the top source files
    bundled = []
    for path, text in list(files_map.items())[:6]:
        numbered = "\n".join(
            f"{i + 1}: {line}" for i, line in enumerate(text.splitlines()[:120])
        )
        bundled.append(f"=== FILE: {path} ===\n{numbered}")
    code_context = "\n\n".join(bundled)

    prompt = f"""
You are a senior principal engineer auditing the GitHub repository "{repo_name}" ({stack}).
Identify exactly 4 concrete, real risks (security gaps, missing edge-case handling, concurrency bugs, or architecture weaknesses) from the files below.

Return a JSON array of objects, each with these exact keys:
- "severity": one of "CRITICAL", "HIGH", "MEDIUM"
- "title": short 5-9 word title
- "file": exact file path from the bundle
- "line": exact integer line number from the bundle
- "summary": 1-sentence technical explanation of the risk
- "question": a direct live interview question citing the exact file and line
- "followUp": a sharper follow-up question to push deeper if the candidate is vague
- "strongAnswer": a concise, ideal engineering answer
- "suggestedFix": a short code snippet fixing the issue

Repository files:
{code_context}
"""

    import time

    client = genai.Client(api_key=api_key)
    models_to_try = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-2.0-flash"]
    response = None
    last_err = None

    for model_name in models_to_try:
        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        temperature=0.3,
                    ),
                )
                break
            except Exception as err:
                last_err = err
                if "503" in str(err) or "UNAVAILABLE" in str(err):
                    time.sleep(1.5)
                    continue
                break
        if response is not None:
            break

    if response is None:
        raise last_err or RuntimeError("All Gemini models unavailable")

    items = json.loads(response.text)
    results = []
    for idx, item in enumerate(items[:5], start=1):
        fpath = item.get("file", "")
        if fpath not in files_map:
            fpath = next(iter(files_map.keys()))
        file_lines = files_map[fpath].splitlines()
        line_num = int(item.get("line", 1) or 1)
        sev = str(item.get("severity", "MEDIUM")).upper()
        if sev not in ("CRITICAL", "HIGH", "MEDIUM"):
            sev = "MEDIUM"

        results.append({
            "id": f"ai-{idx}",
            "severity": sev,
            "title": str(item.get("title", "Architecture risk")),
            "file": fpath,
            "line": max(1, min(line_num, max(1, len(file_lines)))),
            "summary": str(item.get("summary", "")),
            "code": extract_snippet(file_lines, line_num),
            "question": str(item.get("question", "")),
            "followUp": str(item.get("followUp", "")),
            "strongAnswer": str(item.get("strongAnswer", "")),
            "suggestedFix": str(item.get("suggestedFix", "")),
        })
    return results


def scan_file_fallback(file_path: str, content: str) -> list[dict]:
    lines = content.splitlines()
    findings = []
    patterns = [
        (r"""(SECRET|PASSWORD|API_KEY|TOKEN)\s*=\s*["'][^"']{4,}["']""", "CRITICAL", "Possible hardcoded secret", "Credentials in source code can leak in git history.", "What happens if this repo is public or keys rotate?", "Move secrets to environment variables loaded at runtime.", 'SECRET = os.environ["APP_SECRET"]'),
        (r"""\b(eval|exec)\s*\(""", "CRITICAL", "Unsafe dynamic execution", "eval/exec on untrusted input enables code execution.", "Why is eval/exec risky if user input reaches this line?", "Use json.loads or ast.literal_eval instead.", "data = json.loads(raw_input)"),
        (r"""timeout\s*=\s*None""", "HIGH", "HTTP call without timeout", "Missing timeouts can hang worker threads indefinitely.", "What happens if the remote server stops responding?", "Set an explicit timeout (e.g. timeout=5.0).", "res = client.get(url, timeout=5.0)"),
        (r"""TODO|FIXME|HACK""", "MEDIUM", "Unresolved TODO / HACK", "Leftover notes often mark unhandled edge cases.", "What edge case or fix is still missing here?", "Implement explicit validation and add a test.", "# Add explicit validation and unit test"),
    ]
    for idx, line in enumerate(lines, start=1):
        for regex, sev, title, summary, question, strong, fix in patterns:
            if re.search(regex, line, re.IGNORECASE):
                findings.append({
                    "id": f"r-{len(findings) + 1}-{idx}",
                    "severity": sev,
                    "title": title,
                    "file": file_path,
                    "line": idx,
                    "summary": summary,
                    "code": extract_snippet(lines, idx),
                    "question": f"In {file_path} at line {idx}: {question}",
                    "followUp": f"How would you fix {file_path}:{idx} safely in production?",
                    "strongAnswer": strong,
                    "suggestedFix": fix,
                })
                break
        if len(findings) >= 2:
            break
    return findings


async def analyze_github_repo(repo_url: str) -> dict:
    owner, repo = parse_github_url(repo_url)
    headers = {"Accept": "application/vnd.github+json"}
    gh_token = os.getenv("GITHUB_TOKEN")
    if gh_token:
        headers["Authorization"] = f"Bearer {gh_token}"

    async with httpx.AsyncClient(timeout=12.0, headers=headers) as client:
        meta_res = await client.get(f"https://api.github.com/repos/{owner}/{repo}")
        if meta_res.status_code != 200:
            raise ValueError(f"Could not access repo '{owner}/{repo}' (status {meta_res.status_code}). Is it public?")
        meta = meta_res.json()
        branch = meta.get("default_branch", "main")

        tree_res = await client.get(f"https://api.github.com/repos/{owner}/{repo}/git/trees/{branch}?recursive=1")
        if tree_res.status_code != 200:
            raise ValueError("Could not read repository file tree.")
        tree = tree_res.json().get("tree", [])

        all_paths = [item["path"] for item in tree if item["type"] == "blob"]
        source_paths = [
            p for p in all_paths
            if p.endswith(CODE_EXTENSIONS) and not any(s in p.lower() for s in SKIP_PARTS)
        ][:8]

        files_map: dict[str, str] = {}
        for path in source_paths:
            raw_url = f"https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{path}"
            file_res = await client.get(raw_url)
            if file_res.status_code == 200 and len(file_res.text) < 120_000:
                files_map[path] = file_res.text

    stack = detect_stack(all_paths)
    risks: list[dict] = []

    if files_map:
        try:
            risks = ask_gemini_for_risks(f"{owner}/{repo}", stack, files_map)
        except Exception as err:
            print("Gemini fallback triggered:", err)

    if not risks:
        for path, text in files_map.items():
            risks.extend(scan_file_fallback(path, text))
            if len(risks) >= 5:
                break

    if not risks and files_map:
        first_path, first_text = next(iter(files_map.items()))
        risks.append({
            "id": "arch-1",
            "severity": "MEDIUM",
            "title": "Architecture & edge-case walkthrough",
            "file": first_path,
            "line": 1,
            "summary": "No static risks flagged—ready for architecture defense.",
            "code": extract_snippet(first_text.splitlines(), 1, radius=5),
            "question": f"Walking through {first_path} at line 1: what is the biggest edge case that could break this under heavy load?",
            "followUp": "How would you monitor and recover if this module fails mid-request?",
            "strongAnswer": "Add input validation boundaries, explicit timeouts, structured logging, and failure-path tests.",
            "suggestedFix": "# Add explicit validation, structured logging, and unit tests",
        })

    return {
        "name": f"{owner}/{repo}",
        "stack": stack,
        "filesCount": len(files_map),
        "summary": meta.get("description") or f"Scanned {len(files_map)} source files from the {branch} branch.",
        "risks": risks[:6],
    }