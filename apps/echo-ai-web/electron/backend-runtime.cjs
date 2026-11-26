"use strict";

const { createBackendRuntime } = require("@echo/electron-shared/backend-runtime.cjs");
const backendAddress = require("./backend-address.cjs");

module.exports = createBackendRuntime({
  backendPortResolver: (packaged, override) =>
    backendAddress.backendPort(packaged, override),
});
