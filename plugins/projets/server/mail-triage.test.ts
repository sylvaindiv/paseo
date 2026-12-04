import { describe, expect, it, vi } from "vitest";
import { analyzeMail, registerMailTriage } from "./mail-triage.js";

describe("analyse du mail", () => {
  it("garde les précisions et écarte un projet absent de Things", async () => {
    const threadId = "12b1d518-f336-4634-9a4e-2e44f7539f9e";
    const task = {
      title: "Valider la maquette",
      notes: "",
      subtasks: [],
      deadline: "2026-11-30",
      projectId: "absent",
    };
    const run = vi.fn(async (_prompt: string) => ({
      status: "idle",
      lastMessage: JSON.stringify({
        summary: "Maquette à valider.",
        answer: "Valide la maquette lundi.",
        task,
      }),
    }));
    const agent = {
      refresh: async () => null,
      run,
      hibernate: vi.fn(async () => {}),
    };
    const open = vi.fn(async () => agent);
    const handle = vi.fn();
    registerMailTriage({ handle } as never, open as never);
    const [contract, handler] = handle.mock.calls[0];
    expect(contract).toBe(analyzeMail);
    const input = analyzeMail.input.parse({
      threadId,
      sender: "Camille",
      subject: "Maquette",
      body: "Valider la maquette.",
      today: "2026-11-28",
      guidance: "Pour lundi",
      related: [{ sender: "Léa", subject: "Compte rendu", body: "Les textes sont validés." }],
      projects: [{ id: "atelier", title: "Atelier" }],
    });
    const result = await handler(input, { paseo: { agents: { ref: () => agent } } });
    expect(result.task).toEqual({ ...task, projectId: null });
    expect(run.mock.calls[0][0]).toContain('"guidance":"Pour lundi"');
    expect(run.mock.calls[0][0]).toContain('"related":[{"sender":"Léa"');
    expect(run.mock.calls[0][0]).toContain(
      "Retire de la tâche ce qu’un autre mail confirme déjà fait",
    );
    expect(agent.hibernate).toHaveBeenCalledOnce();
  });

  it.each([
    { second: '{"summary":"Résumé","answer":"Action","task":null}', succeeds: true },
    { second: '{"summary":"Résumé","task":null}', succeeds: false },
  ])(
    "demande une seule reformulation dans le même fil ($succeeds)",
    async ({ second, succeeds }) => {
      const threadId = "12b1d518-f336-4634-9a4e-2e44f7539f9e";
      const run = vi
        .fn<(prompt: string, options: { messageId: string }) => Promise<unknown>>()
        .mockResolvedValueOnce({ status: "idle", lastMessage: "Réponse en prose." })
        .mockResolvedValueOnce({ status: "idle", lastMessage: second });
      const hibernate = vi.fn(async () => {});
      const agent = {
        refresh: async () => ({ agent: { labels: { "projets.coach": threadId } } }),
        run,
        hibernate,
      };
      const open = vi.fn();
      const handle = vi.fn();
      const ref = vi.fn(() => agent);
      registerMailTriage({ handle } as never, open as never);
      const [, handler] = handle.mock.calls[0];
      const request = handler(
        {
          threadId,
          sender: "Camille",
          subject: "Maquette",
          body: "Contenu témoin.",
          today: "2026-12-03",
          guidance: "Correction témoin",
          projects: [],
        },
        { paseo: { agents: { ref } } },
      );

      if (succeeds) await expect(request).resolves.toMatchObject({ answer: "Action" });
      else await expect(request).rejects.toThrow("La réponse du coach est illisible.");
      expect(ref).toHaveBeenCalledExactlyOnceWith(threadId);
      expect(open).not.toHaveBeenCalled();
      expect(run).toHaveBeenCalledTimes(2);
      expect(run.mock.calls[1][0]).toContain("Reformule ta dernière réponse");
      expect(run.mock.calls[1][1].messageId).not.toBe(run.mock.calls[0][1].messageId);
      expect(hibernate).toHaveBeenCalledOnce();
    },
  );
});
