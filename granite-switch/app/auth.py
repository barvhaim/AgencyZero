import hmac
import os

from fastapi import Header, HTTPException, status


DECISION_SERVICE_TOKEN = os.getenv("DECISION_SERVICE_TOKEN", "")


def authenticate(
    authorization: str | None = Header(default=None),
) -> None:
    if not DECISION_SERVICE_TOKEN:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Decision service authentication is not configured",
        )

    expected = f"Bearer {DECISION_SERVICE_TOKEN}"

    # Compare bytes: compare_digest raises on non-ASCII str.
    if authorization is None or not hmac.compare_digest(
        authorization.encode(),
        expected.encode(),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized",
            headers={"WWW-Authenticate": "Bearer"},
        )
        

# A separate token: the agent's container can ask for decisions but not read records.
def authenticate_reader(authorization: str | None = Header(default=None)) -> None:
    token = os.getenv("DECISION_READ_TOKEN", "")

    # The same value for both would let the agent read every record, arguments included.
    if not token or hmac.compare_digest(token.encode(), DECISION_SERVICE_TOKEN.encode()):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Set DECISION_READ_TOKEN to a value different from DECISION_SERVICE_TOKEN",
        )

    if authorization is None or not hmac.compare_digest(
        authorization.encode(), f"Bearer {token}".encode()
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")
