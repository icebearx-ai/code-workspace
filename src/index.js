const config = require("./core/config");
const doctor = require("./core/doctor");
const init = require("./core/init");
const initializer = require("./core/initializer");
const i18n = require("./i18n");
const language = require("./core/language");
const managedFiles = require("./core/managed-files");
const project = require("./core/project");
const validation = require("./core/validation");

module.exports = {
  ...require("./core/workspace-manifest"),
  ...require("./core/local-bindings"),
  ...require("./core/effective-config"),
  ...require("./core/installer"),
  ...require("./core/project-profiles"),
  ...require("./core/profile-application"),
  ...require("./core/project-acquisition"),
  ...require("./core/project-repositories"),
  ...require("./core/shared-initializer"),
  ...config,
  ...doctor,
  ...init,
  ...initializer,
  ...i18n,
  ...language,
  ...managedFiles,
  ...project,
  ...validation,
};
