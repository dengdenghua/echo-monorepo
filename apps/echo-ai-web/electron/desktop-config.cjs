"use strict";

const { createDesktopConfig } = require("@echo/electron-shared/desktop-config.cjs");

module.exports = createDesktopConfig({
  resourceDirectories: ["agents", "prompts", "protocols"],
  resourceFiles: ["skills.lock.json"],
});
