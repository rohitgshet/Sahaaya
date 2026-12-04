"""Vercel Flask entrypoint when Root Directory is set to `backend`."""
from app import create_app

app = create_app()
