"""Recent evaluations: kept in memory for the controller, appended to a file for people."""

import json
import logging
import os
from collections import deque

logger = logging.getLogger("granite-switch.records")

LOG_FILE = os.getenv("DECISION_LOG_FILE", "")
RECORDS: deque[dict] = deque(maxlen=500)


def save(record: dict) -> None:
    line = json.dumps(record)
    logger.info(line)

    if not LOG_FILE:
        return

    try:
        with open(LOG_FILE, "a", encoding="utf-8") as file:
            file.write(line + "\n")
    except OSError as error:
        logger.warning("Could not write %s: %s", LOG_FILE, error)
