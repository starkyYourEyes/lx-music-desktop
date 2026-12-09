export interface GitHubUserApiLimits {
  readonly maxScriptBytes: number
  readonly maxFiles: number
  readonly maxTotalBytes: number
  readonly maxConcurrency: number
  readonly maxArchiveBytes: number
  readonly maxArchiveEntries: number
}

export interface GitHubUserApiSnapshotFile {
  path: string
  blobSha: string
  size: number
  group: string
  /** Present for release snapshots, whose scripts come extracted from the release archive. */
  script?: string
}

export interface GitHubUserApiRelease {
  version: string
  asset: {
    name: string
    url: string
    size: number
    sha256: string | null
  }
}

export type GitHubUserApiRepository = LX.UserApi.GitHubRepository

export interface GitHubUserApiRepo {
  key: 'pdone' | 'ikun' | 'guoyue'
  repository: GitHubUserApiRepository
  label: string
  branch: 'main'
  layout: 'latest' | 'versioned' | 'release'
}

export interface GitHubUserApiSnapshot {
  repository: GitHubUserApiRepository
  commitSha: string
  version: string
  files: GitHubUserApiSnapshotFile[]
}

export interface GitHubUserApiRemoteInfo {
  provider: 'github'
  repository: GitHubUserApiRepository
  version: string
  group: string
  path: string
  blobSha: string
  commitSha: string
}

export interface GitHubUserApiDownload {
  script: string
  remote: GitHubUserApiRemoteInfo
}

export interface GitHubUserApiError extends Error {
  code: string
  detail: string
}

export const GITHUB_USER_API_LIMITS: Readonly<GitHubUserApiLimits>
export const GITHUB_USER_API_REPOS: ReadonlyArray<Readonly<GitHubUserApiRepo>>
export const GITHUB_USER_API_BRANCH: 'main'

export const getGitHubUserApiRepo: (repository: unknown) => Readonly<GitHubUserApiRepo> | null

export const getGitHubUserApiSourceGroup: (
  repository: string,
  version: string,
  filePath: string,
) => string | null

/** A source name for display, without backtick-quoted links such as aya `https://t.me/...`. */
export const formatUserApiName: <T>(name: T) => T

export const formatGitHubUserApiName: (
  name: string,
  remote?: { repository?: unknown } | null,
) => string

export const createGitHubUserApiError: (
  code: string,
  detail?: string,
) => GitHubUserApiError

export const parseGitHubUserApiSnapshot: (
  repository: string,
  branchData: unknown,
  treeData: unknown,
) => GitHubUserApiSnapshot

export const parseGitHubUserApiRelease: (
  repository: string,
  releaseData: unknown,
) => GitHubUserApiRelease

export const parseGitHubUserApiReleaseArchive: (
  repository: string,
  release: GitHubUserApiRelease,
  commitSha: string,
  archive: Buffer,
) => GitHubUserApiSnapshot

export const buildGitHubUserApiRawUrl: (
  repository: string,
  commitSha: string,
  filePath: string,
) => string

export const buildGitHubUserApiCdnUrl: (
  repository: string,
  commitSha: string,
  filePath: string,
) => string

export const downloadGitHubUserApiScripts: (
  snapshot: GitHubUserApiSnapshot,
  fetchScript: (file: GitHubUserApiSnapshotFile) => string | Promise<string>,
) => Promise<GitHubUserApiDownload[]>
