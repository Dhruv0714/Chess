import os
import sys
from typing import Dict, Literal

Color = Literal["blue", "cyan", "dim", "green", "magenta", "red", "yellow"]

_COLOR_CODES: Dict[Color, str] = {
    "blue": "94",
    "cyan": "96",
    "dim": "2",
    "green": "92",
    "magenta": "95",
    "red": "91",
    "yellow": "93",
}


def print_colored(message: str, color: Color) -> None:
    if sys.stdout.isatty() and not os.environ.get("NO_COLOR"):
        print(f"\033[{_COLOR_CODES[color]}m{message}\033[0m", flush=True)
    else:
        print(message, flush=True)
