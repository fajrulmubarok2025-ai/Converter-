import React, {useCallback, useEffect, useState} from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  RefreshCw,
  Search,
  Smartphone,
  AlertCircle,
} from 'lucide-react';
import type {GitHubReleaseInfo} from '../types';
import type {TranslationKeys} from '../i18n';
import {formatBytes} from '../utils/mediaUtils';
import {
  CAPACITOR_CONFIG_JSON,
  downloadTextFile,
  GITHUB_ACTIONS_APK_YAML,
} from '../utils/githubTemplates';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.1.0';
const REPO_STORAGE_KEY = 'klipfoto_github_repo';
const DEFAULT_REPO = 'fajrulmubarok2025-ai/Converter-';

/**
 * Compares two semver-like tags (e.g. "v1.0.4" vs "1.0.3").
 * Returns >0 if remote > current, 0 if equal, <0 if remote < current.
 */
function compareVersions(remoteTag: string, currentVer: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(remoteTag);
  const b = parse(currentVer);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface UpdatesHubProps {
  t: TranslationKeys;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  onInstallApp: () => Promise<boolean>;
  needRefresh: boolean;
  onApplyUpdate: () => void;
  onCheckUpdate: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const UpdatesHub: React.FC<UpdatesHubProps> = ({
  t,
  isInstallable,
  isInstalled,
  isIOS,
  onInstallApp,
  needRefresh,
  onApplyUpdate,
  onCheckUpdate,
  onToast,
}) => {
  const [checkingSw, setCheckingSw] = useState(false);
  const [repoInput, setRepoInput] = useState<string>(() => {
    try {
      return localStorage.getItem(REPO_STORAGE_KEY) || DEFAULT_REPO;
    } catch {
      return DEFAULT_REPO;
    }
  });
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [release, setRelease] = useState<GitHubReleaseInfo | null>(null);
  const [copiedKey, setCopiedKey] = useState<'yaml' | 'cap' | null>(null);

  const fetchLatestRelease = useCallback(
    async (rawRepo: string, persist = true) => {
      const cleaned = rawRepo
        .trim()
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/\/+$/, '');

      if (!cleaned || !cleaned.includes('/')) {
        setRepoError(t.githubNoRepo);
        setRelease(null);
        return;
      }

      if (persist) {
        try {
          localStorage.setItem(REPO_STORAGE_KEY, cleaned);
        } catch {
          // ignore
        }
      }

      setLoadingRepo(true);
      setRepoError(null);

      try {
        const res = await fetch(`https://api.github.com/repos/${cleaned}/releases/latest`, {
          headers: {Accept: 'application/vnd.github+json'},
        });
        if (res.status === 403 || res.status === 429) {
          setRepoError(t.githubRateLimit);
          setRelease(null);
          return;
        }
        if (res.status === 404) {
          setRepoError(t.githubNotFound);
          setRelease(null);
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as GitHubReleaseInfo;
        setRelease(data);
      } catch {
        setRepoError(t.githubError);
      } finally {
        setLoadingRepo(false);
      }
    },
    [t.githubError, t.githubNoRepo, t.githubNotFound, t.githubRateLimit],
  );

  // Automatically check latest APK release when opening the Updates tab
  useEffect(() => {
    fetchLatestRelease(repoInput, false).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCheckSw = async () => {
    setCheckingSw(true);
    try {
      await onCheckUpdate();
      await fetchLatestRelease(repoInput, false);
      if (!needRefresh) {
        onToast(t.updateStatusUpToDate);
      }
    } finally {
      setTimeout(() => setCheckingSw(false), 400);
    }
  };

  const handleCheckGitHub = async (e: React.FormEvent) => {
    e.preventDefault();
    await fetchLatestRelease(repoInput, true);
  };

  const handleCopy = async (content: string, key: 'yaml' | 'cap') => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKey(key);
      onToast(t.copied);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const apkAssets = (release?.assets || []).filter((a) =>
    a.name.toLowerCase().endsWith('.apk'),
  );
  const versionDiff = release ? compareVersions(release.tag_name, APP_VERSION) : 0;
  const hasNewApk = versionDiff > 0 && apkAssets.length > 0;

  return (
    <div className="space-y-8">
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#1E1610] dark:text-[#F6F0E4] text-balance">
          {t.updatesTitle}
        </h1>
        <p className="text-sm sm:text-[15px] text-[#685847] dark:text-[#A89F8F] max-w-2xl">
          {t.updatesSubtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Card 1: Direct Install & In-Place Auto Update */}
        <div className="cinema-card rounded-3xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-base font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
                <Smartphone className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365]" />
                <span>{t.appStatusCard}</span>
              </div>
              <div className="text-xs text-[#685847] dark:text-[#A89F8F] font-mono-num">
                {t.currentVersion}: v{APP_VERSION} ·{' '}
                {isInstalled ? t.installedBadge : 'Web / PWA'}
              </div>
            </div>
          </div>

          <div
            className={`rounded-xl p-4 flex items-start gap-3 border ${
              needRefresh || hasNewApk
                ? 'border-[#C99646]/40 dark:border-[#DFB365]/30 bg-[#FBF4E6] dark:bg-[#192034] text-[#5C3D12] dark:text-[#F0D9AA]'
                : 'border-[#8A6028]/14 dark:border-[#DFB365]/12 bg-[#F7F2E8]/75 dark:bg-[#141A29]/75 text-[#3E3024] dark:text-[#DDD4C4]'
            }`}
          >
            {needRefresh || hasNewApk ? (
              <RefreshCw className="w-5 h-5 shrink-0 mt-0.5 text-[#8E5F1E] dark:text-[#DFB365]" />
            ) : (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400" />
            )}
            <div className="text-sm font-medium leading-snug">
              {checkingSw
                ? t.updateStatusChecking
                : needRefresh
                  ? t.updateStatusAvailable
                  : hasNewApk && release
                    ? `${t.apkUpdateAvailable}: v${APP_VERSION} → ${release.tag_name}`
                    : t.updateStatusUpToDate}
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {needRefresh ? (
              <button
                type="button"
                onClick={onApplyUpdate}
                className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>{t.applyUpdateBtn}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCheckSw}
                disabled={checkingSw}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#2A1F15] dark:bg-[#F6F0E4] hover:bg-[#3B2C1E] dark:hover:bg-white text-[#FFFDF9] dark:text-[#140F08] text-sm font-semibold cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${checkingSw ? 'animate-spin' : ''}`} />
                <span>{t.checkUpdateBtn}</span>
              </button>
            )}

            {hasNewApk && apkAssets[0] && (
              <a
                href={apkAssets[0].browser_download_url}
                className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl text-sm font-semibold"
              >
                <Download className="w-4 h-4" />
                <span>{t.githubDownloadApk}</span>
              </a>
            )}

            {isInstallable && !isInstalled && (
              <button
                type="button"
                onClick={onInstallApp}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl border border-[#8E5F1E] dark:border-[#DFB365] text-[#8E5F1E] dark:text-[#DFB365] hover:bg-[#FBF4E6] dark:hover:bg-[#192034] text-sm font-semibold cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>{t.installApp}</span>
              </button>
            )}
          </div>

          <div className="pt-4 border-t border-[#8A6028]/12 dark:border-[#DFB365]/12 space-y-2">
            <h3 className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
              {t.pwaInstallTitle}
            </h3>
            <p className="text-xs sm:text-sm text-[#685847] dark:text-[#A89F8F] leading-relaxed">
              {t.pwaInstallDesc}
            </p>
            {isIOS ? (
              <div className="mt-2 rounded-xl bg-[#F7F2E8]/80 dark:bg-[#141A29]/80 p-3.5 text-xs text-[#3E3024] dark:text-[#DDD4C4] space-y-1">
                <div className="font-semibold">{t.iosGuideTitle}</div>
                <div>{t.iosGuideStep1}</div>
                <div>{t.iosGuideStep2}</div>
              </div>
            ) : (
              <p className="text-xs text-[#685847] dark:text-[#A89F8F]">{t.androidGuideHint}</p>
            )}
          </div>
        </div>

        {/* Card 2: Real GitHub Releases APK Checker */}
        <div className="cinema-card rounded-3xl p-6 space-y-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-base font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
              <GitBranch className="w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365]" />
              <span>{t.githubTitle}</span>
            </div>
            <p className="text-xs sm:text-sm text-[#685847] dark:text-[#A89F8F] leading-relaxed">
              {t.githubDesc}
            </p>
          </div>

          <form onSubmit={handleCheckGitHub} className="space-y-3">
            <label className="block text-xs font-semibold text-[#4A3B2C] dark:text-[#D1C7B6]">
              {t.githubRepoLabel}
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder={t.githubRepoPlaceholder}
                className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#F7F2E8]/70 dark:bg-[#141A29] text-sm text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A] dark:placeholder:text-[#7F776A] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365]"
              />
              <button
                type="submit"
                disabled={loadingRepo}
                className="btn-cinema inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Search className="w-4 h-4" />
                <span>{loadingRepo ? t.githubChecking : t.githubCheckBtn}</span>
              </button>
            </div>
          </form>

          {repoError && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/30 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{repoError}</span>
            </div>
          )}

          {release && (
            <div className="rounded-xl border border-[#8A6028]/18 dark:border-[#DFB365]/18 bg-[#F7F2E8]/75 dark:bg-[#141A29]/75 p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-[#685847] dark:text-[#A89F8F]">
                    {t.githubLatestTag} · {new Date(release.published_at).toLocaleDateString()} ·{' '}
                    <span
                      className={
                        versionDiff > 0
                          ? 'text-[#8E5F1E] dark:text-[#DFB365] font-medium'
                          : 'text-emerald-700 dark:text-emerald-400 font-medium'
                      }
                    >
                      {versionDiff > 0 ? t.apkUpdateAvailable : t.apkUpToDate}
                    </span>
                  </div>
                  <div className="text-base font-bold text-[#1E1610] dark:text-[#F6F0E4] font-mono-num">
                    {release.tag_name}
                  </div>
                  {release.name && release.name !== release.tag_name && (
                    <div className="text-xs text-[#4A3B2C] dark:text-[#D1C7B6]">{release.name}</div>
                  )}
                </div>
                <a
                  href={release.html_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#8E5F1E] dark:text-[#DFB365] hover:underline whitespace-nowrap"
                >
                  <span>{t.githubOpenRelease}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              {apkAssets.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#4A3B2C] dark:text-[#D1C7B6]">
                    {t.githubAssetsTitle}
                  </div>
                  {apkAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[#8A6028]/14 dark:border-[#DFB365]/14 bg-[#FFFDF9] dark:bg-[#101522] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#1E1610] dark:text-[#F6F0E4] truncate">
                          {asset.name}
                        </div>
                        <div className="text-xs font-mono-num text-[#685847] dark:text-[#A89F8F]">
                          {formatBytes(asset.size)} · {asset.download_count}×
                        </div>
                      </div>
                      <a
                        href={asset.browser_download_url}
                        className="btn-cinema inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t.githubDownloadApk}</span>
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300">{t.githubNoApk}</p>
              )}

              {release.body && (
                <pre className="text-xs whitespace-pre-wrap text-[#685847] dark:text-[#A89F8F] max-h-36 overflow-y-auto pt-2 border-t border-[#8A6028]/12 dark:border-[#DFB365]/12 font-sans">
                  {release.body}
                </pre>
              )}
            </div>
          )}

          <p className="text-xs text-[#685847] dark:text-[#A89F8F] leading-relaxed pt-2 border-t border-[#8A6028]/12 dark:border-[#DFB365]/12">
            {t.githubNote}
          </p>
        </div>
      </div>

      {/* Section 3: Collapsible Developer Templates (keeps Updates Hub clean for everyday users) */}
      <details className="cinema-card rounded-3xl overflow-hidden group">
        <summary className="px-6 py-5 flex items-center justify-between gap-4 cursor-pointer list-none select-none hover:bg-[#EFE8DB]/35 dark:hover:bg-[#171E2E]/60 transition-colors">
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-base font-semibold text-[#1E1610] dark:text-[#F6F0E4]">
              {t.githubLatestTag === 'Rilis Terbaru'
                ? 'Pengaturan Developer & Template Build APK'
                : 'Developer Setup & APK Build Templates'}
            </h2>
            <p className="text-xs sm:text-sm text-[#685847] dark:text-[#A89F8F] truncate">
              {t.githubLatestTag === 'Rilis Terbaru'
                ? 'Konfigurasi GitHub Actions, Capacitor, dan kunci tanda tangan APK permanen'
                : 'GitHub Actions workflow, Capacitor config, and permanent APK signing guide'}
            </p>
          </div>
          <ChevronDown className="dev-chevron w-5 h-5 text-[#8E5F1E] dark:text-[#DFB365] transition-transform duration-200 shrink-0" />
        </summary>

        <div className="px-6 pb-6 space-y-6">
          <div className="batik-rule" />

          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <p className="text-sm text-[#685847] dark:text-[#A89F8F] max-w-2xl">{t.builderDesc}</p>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => downloadTextFile(GITHUB_ACTIONS_APK_YAML, 'build-apk.yml')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-xs sm:text-sm font-medium text-[#2E231A] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#1A2133] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                <span>{t.builderDownloadYaml}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(CAPACITOR_CONFIG_JSON, 'capacitor.config.json')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-xs sm:text-sm font-medium text-[#2E231A] dark:text-[#EAE2D3] hover:bg-[#EFE8DB]/60 dark:hover:bg-[#1A2133] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365]" />
                <span>capacitor.config.json</span>
              </button>
            </div>
          </div>

          <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs sm:text-sm text-[#685847] dark:text-[#A89F8F]">
            {[t.builderStep1, t.builderStep2, t.builderStep3, t.builderStep4].map((step, i) => (
              <li
                key={i}
                className="rounded-2xl bg-[#F7F2E8]/80 dark:bg-[#141A29]/80 border border-[#8A6028]/14 dark:border-[#DFB365]/12 p-4 space-y-1.5"
              >
                <div className="font-mono-num text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365]">
                  0{i + 1}
                </div>
                <p className="leading-relaxed text-[#3E3024] dark:text-[#DDD4C4]">{step}</p>
              </li>
            ))}
          </ol>

          <div className="rounded-2xl border border-[#C99646]/35 dark:border-[#DFB365]/25 bg-[#FBF4E6] dark:bg-[#191F30] p-4 text-xs sm:text-sm text-[#5C3D12] dark:text-[#F0D9AA] leading-relaxed space-y-1.5">
            <div className="font-semibold">
              {t.githubLatestTag === 'Rilis Terbaru'
                ? 'Supaya Update APK Permanen Tanpa Uninstall Selamanya'
                : 'Permanent In-Place APK Updates (No Uninstall Ever)'}
            </div>
            <p className="text-xs opacity-90">
              {t.githubLatestTag === 'Rilis Terbaru'
                ? 'Cache GitHub Actions bisa kedaluwarsa setelah 7 hari atau berbeda antar tag/branch sehingga kunci tanda tangan berubah. Simpan 4 Secret ini sekali saja di GitHub Repo → Settings → Secrets and variables → Actions: ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD. Saat pertama kali beralih ke keystore baru, lakukan 1× uninstall terakhir; setelah itu semua update berikutnya selalu menimpa langsung tanpa uninstall.'
                : 'GitHub Actions cache expires after 7 days or misses across branches/tags, causing key mismatch. Save these 4 Secrets once in GitHub Repo → Settings → Secrets and variables → Actions: ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD. Switching to a new keystore requires one final uninstall; every update after that installs cleanly in place.'}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono-num font-medium text-[#685847] dark:text-[#A89F8F]">
                  .github/workflows/build-apk.yml
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(GITHUB_ACTIONS_APK_YAML, 'yaml')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer"
                >
                  {copiedKey === 'yaml' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'yaml' ? t.copied : t.copy}</span>
                </button>
              </div>
              <pre className="rounded-xl bg-[#0B0F1A] text-[#EAE2D3] border border-[#DFB365]/15 p-4 text-[11px] leading-relaxed overflow-x-auto max-h-60 font-mono">
                {GITHUB_ACTIONS_APK_YAML}
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono-num font-medium text-[#685847] dark:text-[#A89F8F]">
                  capacitor.config.json
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(CAPACITOR_CONFIG_JSON, 'cap')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer"
                >
                  {copiedKey === 'cap' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'cap' ? t.copied : t.copy}</span>
                </button>
              </div>
              <pre className="rounded-xl bg-[#0B0F1A] text-[#EAE2D3] border border-[#DFB365]/15 p-4 text-[11px] leading-relaxed overflow-x-auto max-h-60 font-mono">
                {CAPACITOR_CONFIG_JSON}
              </pre>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
};
