import type { AgentMarkModule, MarkBodyProps } from './marks'

// Shared by lightweight surfaces too, without importing the full brand registry.
export const NEUTRAL_MARK: AgentMarkModule = {
  viewBox: '0 0 24 24',
  Body({ mono }: MarkBodyProps) {
    const stroke = mono ? 'currentColor' : 'var(--text-secondary)'
    return (
      <>
        {!mono && (
          <path
            d="M12 2.75 20 7.37 12 12 4 7.37Z"
            fill="var(--text-secondary)"
            fillOpacity="0.14"
          />
        )}
        <path
          d="M12 2.75 20 7.37v9.26L12 21.25 4 16.63V7.37L12 2.75Z"
          fill="none"
          stroke={stroke}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M4 7.37 12 12l8-4.63M12 12v9.25"
          fill="none"
          stroke={stroke}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    )
  },
}
