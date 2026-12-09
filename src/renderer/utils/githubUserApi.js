import { httpFetch } from './request'
import {
  getGitHubUserApiRepo,
  createGitHubUserApiError,
  parseGitHubUserApiSnapshot,
  parseGitHubUserApiRelease,
  parseGitHubUserApiReleaseArchive,
  buildGitHubUserApiRawUrl,
  buildGitHubUserApiCdnUrl,
  downloadGitHubUserApiScripts,
} from '@common/utils/githubUserApi'

const apiHeaders = { Accept: 'application/vnd.github+json' }
const commitShaRxp = /^[0-9a-f]{40}$/i
const retryDelays = [250, 1_000]
const retryableErrorCodes = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ESOCKETTIMEDOUT',
  'ETIMEDOUT',
])

const wait = delay => new Promise(resolve => setTimeout(resolve, delay))

const isRetryableError = error => {
  return retryableErrorCodes.has(error?.code) || error?.message == 'socket hang up'
}

const assertResponse = (response, url) => {
  const statusCode = response?.statusCode ?? 0
  if (statusCode == 200) return response

  const headers = response?.headers ?? {}
  if (statusCode == 403 && headers['x-ratelimit-remaining'] == '0') {
    const reset = headers['x-ratelimit-reset']
    throw createGitHubUserApiError(
      'GITHUB_RATE_LIMIT',
      reset == null ? '' : String(reset),
    )
  }
  throw createGitHubUserApiError('GITHUB_HTTP_ERROR', `${statusCode} ${url}`)
}

export const createGitHubUserApiClient = (request = httpFetch, delay = wait) => {
  const requestWithRetry = async(url, options) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(url, options).promise
      } catch (error) {
        if (!isRetryableError(error) || attempt >= retryDelays.length) throw error
        await delay(retryDelays[attempt])
      }
    }
  }

  const requestApi = async url => {
    const response = await requestWithRetry(url, {
      headers: apiHeaders,
      follow_max: 3,
      timeout: 15_000,
    })
    return assertResponse(response, url).body
  }

  const getReleaseSnapshot = async(repo, apiPrefix) => {
    const release = parseGitHubUserApiRelease(repo.repository, await requestApi(`${apiPrefix}/releases/latest`))
    const commitData = await requestApi(`${apiPrefix}/commits/${encodeURIComponent(release.version)}`)
    const commitSha = commitData?.sha
    if (!commitShaRxp.test(commitSha ?? '')) {
      throw createGitHubUserApiError('GITHUB_INVALID_RESPONSE', 'commit SHA')
    }

    const response = assertResponse(await requestWithRetry(release.asset.url, {
      follow_max: 5,
      timeout: 60_000,
    }), release.asset.url)
    const archive = response.raw instanceof Uint8Array ? Buffer.from(response.raw) : null
    if (!archive) throw createGitHubUserApiError('GITHUB_INVALID_RESPONSE', release.asset.name)
    return parseGitHubUserApiReleaseArchive(repo.repository, release, commitSha, archive)
  }

  const getSnapshot = async repository => {
    const repo = getGitHubUserApiRepo(repository)
    if (!repo) throw createGitHubUserApiError('GITHUB_INVALID_RESPONSE', 'repository')

    const apiPrefix = `https://api.github.com/repos/${repo.repository}`
    if (repo.layout == 'release') return getReleaseSnapshot(repo, apiPrefix)

    const branchData = await requestApi(`${apiPrefix}/branches/${repo.branch}`)
    const commitSha = branchData?.commit?.sha
    if (!commitShaRxp.test(commitSha ?? '')) {
      throw createGitHubUserApiError('GITHUB_INVALID_RESPONSE', 'commit SHA')
    }

    const treeUrl = `${apiPrefix}/git/trees/${commitSha}?recursive=1`
    const treeData = await requestApi(treeUrl)
    return parseGitHubUserApiSnapshot(repo.repository, branchData, treeData)
  }

  const downloadSnapshot = snapshot => downloadGitHubUserApiScripts(
    snapshot,
    async file => {
      // Release snapshots already hold the scripts extracted from the archive.
      if (getGitHubUserApiRepo(snapshot.repository)?.layout == 'release') {
        if (typeof file.script != 'string') throw createGitHubUserApiError('GITHUB_INVALID_SCRIPT', file.path)
        return file.script
      }
      const requestOptions = {
        format: 'text',
        follow_max: 3,
        timeout: 30_000,
      }
      const rawUrl = buildGitHubUserApiRawUrl(snapshot.repository, snapshot.commitSha, file.path)
      let url = rawUrl
      let successfulResponse
      try {
        successfulResponse = assertResponse(
          await request(rawUrl, requestOptions).promise,
          rawUrl,
        )
      } catch {
        url = buildGitHubUserApiCdnUrl(snapshot.repository, snapshot.commitSha, file.path)
        successfulResponse = assertResponse(
          await requestWithRetry(url, requestOptions),
          url,
        )
      }
      const { raw } = successfulResponse
      const script = raw instanceof Uint8Array
        ? Buffer.from(raw).toString('utf8')
        : successfulResponse.body
      if (typeof script != 'string') {
        throw createGitHubUserApiError('GITHUB_INVALID_SCRIPT', file.path)
      }
      return script
    },
  )

  return { getSnapshot, downloadSnapshot }
}

const client = createGitHubUserApiClient()

export const getGitHubUserApiSnapshot = repository => client.getSnapshot(repository)
export const downloadGitHubUserApiSnapshot = snapshot => client.downloadSnapshot(snapshot)
