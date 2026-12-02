import { usePluginKeyboardShortcut } from "@getpaseo/plugin/client";
import type { PluginKeyboardShortcut } from "@getpaseo/plugin/client";

export const projectKeyboardShortcuts = [
  { id: "task-close", context: "task", label: "Projets · Fermer la tâche", combo: "Escape" },
  {
    id: "task-create-below",
    context: "task",
    label: "Projets · Ajouter une tâche dessous",
    combo: "Mod+N",
  },
  {
    id: "task-move-up",
    context: "task",
    label: "Projets · Remonter la tâche",
    combo: "Alt+ArrowUp",
  },
  {
    id: "task-move-down",
    context: "task",
    label: "Projets · Descendre la tâche",
    combo: "Alt+ArrowDown",
  },
  { id: "task-next-field", context: "task", label: "Projets · Champ suivant", combo: "ArrowDown" },
  {
    id: "task-previous-field",
    context: "task",
    label: "Projets · Champ précédent",
    combo: "ArrowUp",
  },
  { id: "task-submit", context: "task", label: "Projets · Valider le titre", combo: "Enter" },
  {
    id: "task-delete-empty",
    context: "task",
    label: "Projets · Supprimer la tâche vide",
    combo: "Backspace",
  },
  {
    id: "task-delete-empty-forward",
    context: "task",
    label: "Projets · Supprimer la tâche vide",
    combo: "Delete",
  },
  {
    id: "capture-submit",
    context: "capture",
    label: "Projets · Envoyer la saisie",
    combo: "Enter",
  },
  {
    id: "overview-close",
    context: "overview",
    label: "Projets · Fermer l’aperçu",
    combo: "Escape",
  },
  { id: "menu-next", context: "menu", label: "Projets · Action suivante", combo: "ArrowDown" },
  { id: "menu-previous", context: "menu", label: "Projets · Action précédente", combo: "ArrowUp" },
  { id: "menu-first", context: "menu", label: "Projets · Première action", combo: "Home" },
  { id: "menu-last", context: "menu", label: "Projets · Dernière action", combo: "End" },
  {
    id: "prototype-next",
    context: "prototype",
    label: "Projets · Sous-tâche suivante",
    combo: "Enter",
  },
] as const satisfies readonly PluginKeyboardShortcut[];

export const useProjectShortcut =
  usePluginKeyboardShortcut ??
  (() => (id: string, event: Parameters<ReturnType<typeof usePluginKeyboardShortcut>>[1]) => {
    const shortcut = projectKeyboardShortcuts.find((entry) => entry.id === id);
    if (!shortcut) return false;
    const keys = shortcut.combo.split("+");
    const key = keys.pop();
    return (
      key?.toLowerCase() === event.key.toLowerCase() &&
      (keys.includes("Mod") ? event.metaKey || event.ctrlKey : !event.metaKey && !event.ctrlKey) &&
      event.altKey === keys.includes("Alt") &&
      !event.shiftKey
    );
  });
