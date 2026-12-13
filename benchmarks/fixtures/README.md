# Echo AI runtime contract fixtures

The ten cases in this directory and the two reference plugins under
`demos/arms/` were recovered from the Echo AI standalone repository at
`e681bf43a819b72b502134a394d75177c80f0ffa`. The case and plugin files
retain their original paths and contents. The test functions and the
verifier matched this revision before restoring the fixtures.

Run `tests/test_contract_fixture_verifiers.py`, `tests/test_arm_plugin.py`
and `tests/test_blackboard_arm.py` with pytest from `packages/echo-runtime`.
Set `ECHO_PLAYWRIGHT_HEADED=1` to watch the two browser scenarios in Chromium.
To use an installed Edge browser, set `ECHO_PLAYWRIGHT_CHANNEL=msedge`.
The tests work on temporary copies of the benchmark inputs. The small
`data.db` and `external-contact.log` are synthetic test controls.
