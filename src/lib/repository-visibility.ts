import { isInactiveRepository, type SidebarRepository } from "./sidebar";

/**
 * Content visibility of a repository (#367). The left menu always lists it; only the board
 * leaves out a hidden one. `hidden` is the account's saved choice, `inactive` comes from
 * "Hide inactive repositories" and yields to a reveal for this session. `excluded` means another
 * repository is shown alone (#533).
 */
export type RepositoryVisibility = "visible" | "hidden" | "inactive" | "excluded";

export interface VisibilityState {
  /** Manually hidden repositories, saved per account. */
  hidden: readonly string[];
  /** Hide inactive repositories from the board. */
  hideInactive: boolean;
  /** Inactive repositories shown anyway for this session. */
  revealed: readonly string[];
  /** Clock and grace for the inactivity rule (#430); omitted means inactive at once. */
  now?: number;
  inactiveGraceMs?: number;
  /** The only repository on the board (#533); the choices above are kept and apply again without it. */
  solo?: string | null;
}

type VisibilityRepository = Pick<SidebarRepository, "fullName" | "backlog" | "progress" | "loading" | "lastClosedAt" | "external" | "unavailable">;

/**
 * Showing one repository alone wins over everything, then a manual choice. Automatic hiding uses
 * the sidebar's own inactive group (the account's projects only) and never hides a repository
 * whose error must stay visible.
 */
export function repositoryVisibility(repo: VisibilityRepository, state: VisibilityState): RepositoryVisibility {
  if (state.solo) return state.solo === repo.fullName ? "visible" : "excluded";
  if (state.hidden.includes(repo.fullName)) return "hidden";
  if (state.hideInactive && !repo.external && !repo.unavailable && isInactiveRepository(repo, state.now, state.inactiveGraceMs) && !state.revealed.includes(repo.fullName)) return "inactive";
  return "visible";
}

/** Show a repository on the board: clear a manual choice and reveal it past automatic hiding. */
export function showRepository(state: VisibilityState, name: string): { hidden: string[]; revealed: string[] } {
  return {
    hidden: state.hidden.filter(repo => repo !== name),
    revealed: state.revealed.includes(name) ? [...state.revealed] : [...state.revealed, name],
  };
}

/** Hide a repository manually; any session reveal is dropped so showing it again is one step. */
export function hideRepository(state: VisibilityState, name: string): { hidden: string[]; revealed: string[] } {
  return {
    hidden: state.hidden.includes(name) ? [...state.hidden] : [...state.hidden, name],
    revealed: state.revealed.filter(repo => repo !== name),
  };
}

/**
 * A sidebar click on an automatically hidden repository reveals it only until the next sidebar
 * activation (#467): clicking it again or another repository hides it automatically again.
 * `transient` is the repository the previous click revealed; `autoHidden` says whether `name`
 * is currently hidden by "Hide inactive repositories" (not by a manual choice).
 */
export function stepClickReveal(revealed: readonly string[], transient: string | null, name: string, autoHidden: boolean): { revealed: string[]; transient: string | null; rehidden: boolean } {
  const kept = transient ? revealed.filter(repo => repo !== transient) : [...revealed];
  if (transient === name) return { revealed: kept, transient: null, rehidden: true };
  if (autoHidden) return { revealed: kept.includes(name) ? kept : [...kept, name], transient: name, rehidden: false };
  return { revealed: kept, transient: null, rehidden: false };
}

/** Saved manual choices for repositories that still exist, without duplicates or junk. */
export function restoreHiddenRepositories(saved: unknown, available: readonly string[]): string[] {
  if (!Array.isArray(saved)) return [];
  return [...new Set(saved.filter((name): name is string => typeof name === "string" && available.includes(name)))];
}
