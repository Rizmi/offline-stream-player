#!/usr/bin/env python3
"""Entrypoint for Offline Stream Player web application."""

import argparse
import sys

from osp.config import ConfigError, load_config
from osp.server import serve


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Offline Stream Player web application")
    parser.add_argument("--lan", action="store_true", help="Bind to 0.0.0.0 so devices on your local network can connect")
    args = parser.parse_args(argv)

    try:
        cfg = load_config()
    except ConfigError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 1
    if args.lan:
        cfg.host = "0.0.0.0"
    serve(cfg)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
