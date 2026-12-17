import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerFocusCoach } from "./server/focus-coach.js";
import { registerCoach } from "./server/coach.js";
import { registerMailTriage } from "./server/mail-triage.js";
import { registerProjectContext } from "./server/project-context.js";
import { registerTaskPreparation } from "./server/task-preparation.js";
import { registerTaskCapture } from "./server/task-capture.js";
import { registerSequence } from "./server/sequence.js";

import { registerSequenceTracking } from "./server/sequence-tracking.js";
import { registerWhiteboard } from "./server/whiteboard.js";

export default function contribute(server: PluginServerContext) {
  const sequence = registerSequence(server);
  registerWhiteboard(server);
  const projects = registerProjectContext(server, sequence);
  registerFocusCoach(server, sequence.focusTask, projects.projectIds);
  const stopTracking = registerSequenceTracking(server);
  const capture = registerTaskCapture(server);
  registerTaskPreparation(server, capture.open);
  registerMailTriage(server, capture.open);
  const stopCoach = registerCoach(server, sequence, capture.open);
  return async () => {
    await stopCoach();
    await sequence.stop();
    await capture.stop();
    stopTracking();
    projects();
  };
}
