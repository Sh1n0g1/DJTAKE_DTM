"""SQLiteテーブル。プロジェクト本体はJSON文書として1行に持つ。"""
import time
import uuid

from sqlalchemy import JSON, Boolean, Float, Integer, LargeBinary, String, Text, UniqueConstraint, create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from .. import who
from ..config import DATA

engine = create_engine(f"sqlite:///{DATA / 'waveforge.db'}", connect_args={"check_same_thread": False, "timeout": 30})


@event.listens_for(engine, "connect")
def _pragma(conn, _):
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")


Session = sessionmaker(engine, expire_on_commit=False)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


class Base(DeclarativeBase):
    pass


class Owned:
    """持ち主。新しい行には、いま操作している利用者が自動で入る。"""
    owner: Mapped[str] = mapped_column(String, default=lambda: who.uid(), server_default=who.LOCAL, index=True)


class UserRow(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    google_sub: Mapped[str] = mapped_column(String, unique=True)   # 本人の識別はメールアドレスではなくこの値で行う
    email: Mapped[str] = mapped_column(String)
    name: Mapped[str] = mapped_column(String)
    admin: Mapped[bool] = mapped_column(Boolean, default=False)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    terms_version: Mapped[str] = mapped_column(String)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class KeyRow(Base):
    """利用者ごとのAnthropic APIキー(暗号化済み)。画面には末尾4文字だけ返す。"""
    __tablename__ = "user_keys"
    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    secret: Mapped[bytes] = mapped_column(LargeBinary)
    hint: Mapped[str] = mapped_column(String)


class AiChoiceRow(Base):
    """AIチャットで選んだモデル。行が無ければ初期値を使う。"""
    __tablename__ = "ai_choices"
    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    model: Mapped[str] = mapped_column(String)


class AiUsageRow(Owned, Base):
    """AIチャットで使ったトークン数の、利用者・月・モデルごとの合計。料金は、使った時の単価で足していく。"""
    __tablename__ = "ai_usage"
    __table_args__ = (UniqueConstraint("owner", "month", "model"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    month: Mapped[str] = mapped_column(String)
    model: Mapped[str] = mapped_column(String)
    requests: Mapped[int] = mapped_column(Integer, default=0)
    input: Mapped[int] = mapped_column(Integer, default=0)
    output: Mapped[int] = mapped_column(Integer, default=0)
    cache_read: Mapped[int] = mapped_column(Integer, default=0)
    cache_write: Mapped[int] = mapped_column(Integer, default=0)
    usd: Mapped[float] = mapped_column(Float, default=0)
    unpriced: Mapped[int] = mapped_column(Integer, default=0)   # 単価が分からない呼び出しの数


class AiSharedRow(Owned, Base):
    """サーバーのキーで使った料金の目安。利用者・月ごと。上限の判定に使う。"""
    __tablename__ = "ai_shared"
    __table_args__ = (UniqueConstraint("owner", "month"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    month: Mapped[str] = mapped_column(String)
    usd: Mapped[float] = mapped_column(Float, default=0)


class WaitRow(Base):
    """待機リスト。招待を待つ人のメールアドレスだけを持つ。登録した時、管理者が消した時、1年たった時に消す。"""
    __tablename__ = "waitlist"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    email: Mapped[str] = mapped_column(String, unique=True)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class AuthRow(Base):
    """ログイン中の画面(kind=session)と、MCP・REST用のトークン(kind=token)。値そのものは残さず、ハッシュだけを持つ。"""
    __tablename__ = "auth"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    user_id: Mapped[str] = mapped_column(String, index=True)
    kind: Mapped[str] = mapped_column(String)
    hash: Mapped[str] = mapped_column(String, unique=True)
    name: Mapped[str] = mapped_column(String, default="")
    expires_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    used_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class ProjectRow(Owned, Base):
    __tablename__ = "projects"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    saved_revision: Mapped[int] = mapped_column(Integer, default=0)
    doc: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)
    updated_at: Mapped[float] = mapped_column(Float, default=time.time)


class TransactionRow(Base):
    __tablename__ = "transactions"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    project_id: Mapped[str] = mapped_column(String, index=True)
    revision: Mapped[int] = mapped_column(Integer)
    base_revision: Mapped[int] = mapped_column(Integer)
    actor: Mapped[str] = mapped_column(String)
    kind: Mapped[str] = mapped_column(String, default="edit")  # edit / undo / redo
    label: Mapped[str] = mapped_column(String, default="")
    commands: Mapped[list] = mapped_column(JSON)
    results: Mapped[list] = mapped_column(JSON, default=list)
    patch: Mapped[bytes] = mapped_column(LargeBinary)
    undone: Mapped[bool] = mapped_column(Boolean, default=False)
    idempotency_key: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    timestamp: Mapped[float] = mapped_column(Float, default=time.time)


class TutorialRow(Base):
    """チュートリアルの練習用プロジェクト。通常の曲の一覧には出さない。"""
    __tablename__ = "tutorial_projects"
    project_id: Mapped[str] = mapped_column(String, primary_key=True)
    lesson: Mapped[str] = mapped_column(String)
    version: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String, default="lesson")  # lesson / demo
    refs: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class PracticeMediaRow(Base):
    __tablename__ = "practice_media"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    media_id: Mapped[str] = mapped_column(String)
    version: Mapped[int] = mapped_column(Integer)


class SnapshotRow(Base):
    __tablename__ = "snapshots"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    project_id: Mapped[str] = mapped_column(String, index=True)
    name: Mapped[str] = mapped_column(String)
    revision: Mapped[int] = mapped_column(Integer)
    doc: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class MediaRow(Owned, Base):
    __tablename__ = "media"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String)
    kind: Mapped[str] = mapped_column(String)  # audio / video / recording / sample
    original: Mapped[str] = mapped_column(String, default="")
    frames: Mapped[int] = mapped_column(Integer, default=0)
    channels: Mapped[int] = mapped_column(Integer, default=1)
    source_sample_rate: Mapped[int] = mapped_column(Integer, default=48000)
    peak: Mapped[float] = mapped_column(Float, default=0.0)
    info: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class JobRow(Owned, Base):
    __tablename__ = "jobs"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    project_id: Mapped[str] = mapped_column(String, default="")
    kind: Mapped[str] = mapped_column(String)
    status: Mapped[str] = mapped_column(String, default="queued")
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    params: Mapped[dict] = mapped_column(JSON, default=dict)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class ExportRow(Owned, Base):
    __tablename__ = "exports"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    project_id: Mapped[str] = mapped_column(String, default="")
    filename: Mapped[str] = mapped_column(String)
    path: Mapped[str] = mapped_column(String)
    mime: Mapped[str] = mapped_column(String)
    info: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class PresetRow(Owned, Base):
    __tablename__ = "presets"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    kind: Mapped[str] = mapped_column(String, index=True)  # effect:<type> / synth / sampler / slicer
    name: Mapped[str] = mapped_column(String)
    data: Mapped[dict] = mapped_column(JSON)


class ChatRow(Base):
    __tablename__ = "chat_messages"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    project_id: Mapped[str] = mapped_column(String, index=True)
    role: Mapped[str] = mapped_column(String)
    text: Mapped[str] = mapped_column(Text)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


class SliceSessionRow(Owned, Base):
    """スライス編集の状態。state={params, slices:[...]}。undo/redoは状態の履歴で持つ。"""
    __tablename__ = "slice_sessions"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    media_id: Mapped[str] = mapped_column(String, index=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[dict] = mapped_column(JSON)
    undo: Mapped[list] = mapped_column(JSON, default=list)
    redo: Mapped[list] = mapped_column(JSON, default=list)
    updated_at: Mapped[float] = mapped_column(Float, default=time.time)


class RecordingRow(Owned, Base):
    __tablename__ = "recordings"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String)
    channels: Mapped[int] = mapped_column(Integer)
    sample_rate: Mapped[int] = mapped_column(Integer)
    media_id: Mapped[str | None] = mapped_column(String, nullable=True)
    info: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[float] = mapped_column(Float, default=time.time)


Base.metadata.create_all(engine)
with engine.begin() as _c:  # 持ち主の欄が無かった頃のDB。今までのデータは LOCAL(=管理者)のもの、練習素材は全員のものになる
    for _t in (c.__tablename__ for c in Owned.__subclasses__()):
        if "owner" in {r[1] for r in _c.execute(text(f"PRAGMA table_info({_t})"))}: continue
        _c.execute(text(f"ALTER TABLE {_t} ADD COLUMN owner VARCHAR NOT NULL DEFAULT '{who.LOCAL}'")); _c.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{_t}_owner ON {_t} (owner)"))
        if _t == "media": _c.execute(text("UPDATE media SET owner='' WHERE id IN (SELECT media_id FROM practice_media)"))
