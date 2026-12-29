const { pathToFileURL } = require("node:url");
// A physical entrypoint lets Electron import the worker module from asar.
import(pathToFileURL(process.argv[2]).href).catch((error) => {
  process.stderr.write(`Paseo · ${error.message}\n`);
  process.exitCode = 1;
});
