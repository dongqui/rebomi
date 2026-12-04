const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

const SEND = 'android.intent.action.SEND'

/**
 * Android의 공유 메뉴에 Rebomi를 올린다 (capture.md CAP-4): 글(`text/plain`)을 공유받는
 * 인텐트 필터를 메인 액티비티에 넣는다. 받은 글은 `modules/share-intent` 가 읽는다.
 */
module.exports = function withShareIntent(config) {
  return withAndroidManifest(config, (mod) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults)
    const filters = (activity['intent-filter'] ??= [])
    const has = filters.some((filter) =>
      (filter.action ?? []).some((action) => action.$['android:name'] === SEND),
    )
    if (!has) {
      filters.push({
        action: [{ $: { 'android:name': SEND } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        data: [{ $: { 'android:mimeType': 'text/plain' } }],
      })
    }
    return mod
  })
}
