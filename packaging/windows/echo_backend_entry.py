from __future__ import annotations

import sys


def main() -> int:
    """Dispatch fixed internal protocols before importing the application CLI."""
    worker_flag = "--echo-document-worker"
    if worker_flag in sys.argv[1:]:
        # Worker launch is an internal, argument-free protocol. Malformed calls
        # must not fall through to the CLI and accidentally start another server.
        if sys.argv[1:] != [worker_flag]:
            return 2
        sys.argv = sys.argv[:1]
        from runtime.execution.misc.document_worker import main as worker_main

        return worker_main()

    review_flag = "--echo-markdown-review"
    if review_flag in sys.argv[1:]:
        if sys.platform != "win32" or sys.argv[1:] != [review_flag]:
            return 2
        sys.argv = sys.argv[:1]
        from runtime.execution.suckers.windows_editor_worker import worker_main as preview

        return preview()

    check_flag = "--echo-computer-check"
    if check_flag in sys.argv[1:]:
        if sys.platform != "win32" or sys.argv[1:] not in (
            [check_flag],
            [check_flag, "--wps"],
            [check_flag, "--wps", "--slides"],
            [check_flag, "--wps", "--slides", "--review"],
        ):
            return 2
        from runtime.evals.computer_package import main as check_main

        return check_main(wps=len(sys.argv) >= 3, slides=len(sys.argv) >= 4, review=len(sys.argv) == 5)

    from runtime.cli import main as cli_main

    return cli_main()


if __name__ == "__main__":
    raise SystemExit(main())
