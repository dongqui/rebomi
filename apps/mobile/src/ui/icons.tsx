import Svg, { Circle, Path } from 'react-native-svg'

type Props = { color: string; size?: number; strokeWidth?: number }

/** 디자인(`rebomi-kit.js`)의 선 아이콘. 24 격자, 둥근 끝. */
function Line({ d, color, size = 24, strokeWidth = 2 }: Props & { d: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d={d}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export const HomeIcon = (props: Props) => (
  <Line d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" {...props} />
)

export const SearchIcon = (props: Props) => (
  <Line d="M10.5 3a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15zM16 16l5 5" {...props} />
)

/** 보관함 (세워 둔 책 셋). */
export const LibraryIcon = (props: Props) => (
  <Line d="M5 4h4v16H5zM10.5 4h4v16h-4zM16.5 6l3-1l2.5 14l-3 1z" {...props} />
)

export const CloseIcon = (props: Props) => <Line d="M6 6l12 12M18 6L6 18" {...props} />

/** 이전으로 (되돌아가는 화살표). */
export const BackIcon = (props: Props) => (
  <Line d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" {...props} />
)

export const ChevronIcon = (props: Props) => <Line d="M9 6l6 6-6 6" {...props} />

/** 앞 화면으로 (왼쪽 꺾쇠). */
export const ChevronLeftIcon = (props: Props) => <Line d="M15 6l-6 6 6 6" {...props} />

/** 더 보기 (점 셋). */
export const MoreIcon = ({ color, size = 24 }: Props) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Circle cx={5} cy={12} r={1.8} />
    <Circle cx={12} cy={12} r={1.8} />
    <Circle cx={19} cy={12} r={1.8} />
  </Svg>
)

/** 설정 (조절 막대 두 줄). */
export const SettingsIcon = (props: Props) => (
  <Line
    d="M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0a2 2 0 0 0-4 0M6 17a2 2 0 1 0 4 0a2 2 0 0 0-4 0"
    {...props}
  />
)
