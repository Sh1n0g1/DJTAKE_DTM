"""作曲講座(PROMPT 33章)の練習プロジェクト。空の4トラックを用意するだけで、進み具合はブラウザが持つ。データは shared/gen_compose.py。"""
import json

from ..config import SPEC_PATH
from ..models import Session, TutorialRow
from . import projects as P
from .course import build

COMPOSE: dict = json.loads(SPEC_PATH.with_name("compose.json").read_text(encoding="utf-8"))
KEY = "compose"  # tutorial_projects のレッスン欄に入れる印
# 講座の練習中だけ、AIチャットの指示に足す
COACH = """
いまは作曲講座の練習プロジェクトです。受講者が自分で曲を完成させられるように助けてください。
- 返事は、いま入力されている音に基づく「観察を一つ」と「試すことを一つ」だけにします。曲全体を代わりに作らないでください。
- 好みを採点せず、正解・不正解と言わないでください。コードに無い音も、間違いとして直さないでください。
- propose_commands は受講者が頼んだ時だけ使い、変えるのは1か所にします。
- 名前が「下書き」のミュートされたクリップは、受講者がまだ残していない版です。変更しないでください。"""


def start(version: int) -> dict:
    """ハ長調・4/4・100 BPMで、コード・メロディー・ドラム・ベースが空の練習プロジェクトを作る。"""
    doc, refs = build("作曲講座 自分の8小節", COMPOSE["bpm"], COMPOSE["bars"], {k: None for k in COMPOSE["instruments"]}, {}, data=COMPOSE); P.insert(doc)
    with Session() as s: s.add(TutorialRow(project_id=doc["id"], lesson=KEY, version=version, kind="lesson", refs=refs)); s.commit()
    return {"id": doc["id"], "refs": refs}


def is_practice(pid: str) -> bool:
    with Session() as s: r = s.get(TutorialRow, pid); return bool(r and r.lesson == KEY)
