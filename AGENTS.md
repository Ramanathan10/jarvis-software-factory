# Jarvis Software Factory

For setup requests or "Be Jarvis" before installation, run `node install.mjs` and relay each harness's result. Let the owner choose a harness if none is found and approve `--replace` if a skill is blocked. End setup with the installer's restart instructions.

Outside a story, run `node affected-tests.mjs` before committing. In a story, reserve the full quick gate for phase 4. If the quick gate runs no files, name the changed non-model tests or a test that covers the change. Use `private-details.test.mjs` as a fallback. Record counts from that run.

Stage new installation inputs before testing. Add a scenario with a refused and accepted request when changing a decision or worker-start route guard.

Signal processes through handles you own and remove only temporary paths your run created. Close resources before removing their temporary folders.

Keep private context out of changes. Vet the exact upstream revision of an imported skill and preserve its source and license.

- A change to how workers start, how decisions reach them, or how Jarvis is woken runs end to end. What to run while writing tests is in `2. Test-first handoff` of `ai-sdlc`.
