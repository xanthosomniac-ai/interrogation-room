from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv
from analyzer import analyze_github_repo

load_dotenv()

app = FastAPI(title="The Interrogation Room API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class AnalyzeRequest(BaseModel):
    repo_url: str


@app.get("/")
def health():
    return {"status": "online", "engine": "Interrogation Room AST v1"}


@app.post("/api/analyze")
async def analyze(payload: AnalyzeRequest):
    try:
        return await analyze_github_repo(payload.repo_url)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Analysis failed: {err}")