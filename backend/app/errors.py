class AppError(Exception):
    """APIのエラー形式 {"error": {"code", "message", "details"}} に対応する例外。"""

    def __init__(self, status: int, code: str, message: str, details=None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def not_found(what: str, id_: str) -> AppError:
    return AppError(404, "not_found", f"{what} が見つかりません: {id_}")


def bad(message: str, details=None) -> AppError:
    return AppError(422, "invalid", message, details)
