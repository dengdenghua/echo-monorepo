"use strict";

const { createDesktopConfig } = require("@echo/electron-shared/desktop-config.cjs");

module.exports = createDesktopConfig({
  resourceDirectories: [
    "agents",
    "prompts",
    "protocols",
    "resources",
    "extensions",
    ".echo/plugins",
  ],
  resourceFiles: ["skills.lock.json"],
});
