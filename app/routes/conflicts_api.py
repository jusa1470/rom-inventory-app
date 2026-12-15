from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app import db
from app.auth import require_session

router = APIRouter(prefix="/api/conflicts", tags=["conflicts"],
                   dependencies=[Depends(require_session)])


class Resolve(BaseModel):
    kind: str
    ref: str
    choice: Literal["dismiss", "merge", "reset"]


@router.get("")
def items():
    return {"items": db.list_flags()}


@router.post("/resolve")
def resolve(b: Resolve):
    if b.choice == "merge" and b.kind in ("webami_dup", "webami_ids"):
        keep, *drop = [int(x) for x in b.ref.split("|")]
        for d in drop:
            db.merge_webami(keep, d)
    elif b.choice == "reset" and b.kind == "price_manual":
        db.reset_price_check(b.ref)
    db.dismiss_flag(b.kind, b.ref)
    return {"ok": True}