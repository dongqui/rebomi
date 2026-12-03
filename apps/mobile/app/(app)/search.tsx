import { openOriginal } from '../../src/open-original'
import { SearchScreen } from '../../src/search/search-screen'
import { useAppStores } from '../../src/shell/app-stores'

/** 검색 탭. */
export default function Search() {
  const { search } = useAppStores()
  return <SearchScreen store={search} openUrl={openOriginal} />
}
