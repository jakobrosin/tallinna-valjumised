/** The build date as "2026-12-12" in Europe/Tallinn, written by `define` in vite.config.ts. */
declare const __BUILD_DATE__: string

/** The user manual from README.md, between its two markers; written by the `kasutusjuhend` plugin in vite.config.ts. */
declare module 'virtual:kasutusjuhend' {
  const manual: string
  export default manual
}

/** The newest releases from CHANGELOG.md, checked against its conventions; written by the `muudatuste-logi` plugin in vite.config.ts. */
declare module 'virtual:muudatuste-logi' {
  const changelog: { markdown: string; older: boolean }
  export default changelog
}
