class UserError(Exception):
    """A problem the person can understand and act on. Its text is shown as written."""

    def __init__(self, message: str, code: str = "failed"):
        super().__init__(message)
        self.message = message
        self.code = code
