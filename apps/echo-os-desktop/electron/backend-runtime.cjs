"use strict";

const path = require("path");
const { createBackendRuntime } = require("@echo/electron-shared/backend-runtime.cjs");

module.exports = createBackendRuntime({
  extraCoreDeps: ["av>=12.0", "numpy>=2.0"],
  extraEnv: ({ app }) => ({
    // The desktop backend owns the native system application surface. Use the
    // lightweight native extension so Electron does not start the NAS
    // appliance's private-state lock and Docker control plane.
    ECHO_NATIVE_OS: process.env.ECHO_NATIVE_OS || "1",
    ECHO_APP_EXTENSIONS:
      process.env.ECHO_APP_EXTENSIONS || "appliance.native_extension",
    ECHO_REQUIRED_APP_EXTENSIONS:
      process.env.ECHO_REQUIRED_APP_EXTENSIONS || "1",
    ECHO_ENGINES_DIR: path.join(app.getPath("userData"), "engines"),
  }),
});
