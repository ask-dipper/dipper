- `pnpm client:restart` copies the release's sandbox image to the Docker daemon the web service runs
  code on, when its `DOCKER_HOST` names one of its own. Before, code runs failed after an update until
  someone copied it. Upgrade step: none.
