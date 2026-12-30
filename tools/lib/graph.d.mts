export interface GuardViolation {
  readonly rule: string;
  readonly file: string;
  readonly message: string;
}

export interface DependencyGraph {
  readonly files: string[];
  readonly forward: Map<string, Set<string>>;
  readonly reverse: Map<string, Set<string>>;
  readonly rawImports: Map<string, string[]>;
}

export interface AffectedTestPlan {
  readonly selectedFiles: string[];
  readonly reasons: Record<string, string>;
  readonly excludedControls: string[];
  readonly fallback: string | null;
}

export interface LayerRule {
  readonly allowedInternal: readonly string[];
  readonly forbiddenExternal: readonly string[];
}

export function toPosixPath(p: string): string;
export function parseStaticImports(source: string, filePath?: string): string[];
export function resolveImportTarget(
  fromRelPosix: string,
  specifier: string,
  knownFileSet: ReadonlySet<string>,
): string | null;
export function buildDependencyGraph(rootDir: string): DependencyGraph;
export function computeAffectedTestFiles(params: {
  changedPaths: readonly string[];
  graph: DependencyGraph;
  allTestFiles: readonly string[];
  baseMissing?: boolean;
}): AffectedTestPlan;
export function checkSuiteIntegrity(rootDir: string): {
  ok: boolean;
  violations: GuardViolation[];
  testFileCount: number;
};
export function resolveSrcLayer(
  relPath: string,
  knownLayers: readonly string[],
): string | null;
export function checkModuleLayers(
  rootDir: string,
  layerRules: Readonly<Record<string, LayerRule>>,
): {
  ok: boolean;
  violations: GuardViolation[];
  checkedFiles: number;
};
export function checkDocumentationIntegrity(
  rootDir: string,
  docPaths: readonly string[],
): {
  ok: boolean;
  violations: GuardViolation[];
  checkedDocs: number;
};
export function computeWorkspaceInputDigest(
  rootDir: string,
  extraFiles?: readonly string[],
): string;
