import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle
} from '@renderer/components/ui/item'
import { Switch } from '@renderer/components/ui/switch'
import { type ReactNode, useId } from 'react'

interface SettingRowProps {
  /** Render the control with the ids of the visible title and description. */
  children: (label: { 'aria-describedby': string; 'aria-labelledby': string }) => ReactNode
  description: ReactNode
  /** Extra content under the description. */
  note?: ReactNode
  title: ReactNode
}

/** One settings row whose control takes its accessible name from the visible title. */
export function SettingRow({ children, description, note, title }: SettingRowProps) {
  const id = useId()
  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle id={`${id}-title`}>{title}</ItemTitle>
        <ItemDescription id={`${id}-description`}>{description}</ItemDescription>
        {note}
      </ItemContent>
      <ItemActions>
        {children({
          'aria-describedby': `${id}-description`,
          'aria-labelledby': `${id}-title`
        })}
      </ItemActions>
    </Item>
  )
}

/** A settings row with a switch. */
export function SettingSwitchRow({
  checked,
  disabled,
  onToggle,
  ...row
}: Omit<SettingRowProps, 'children'> & {
  checked: boolean
  disabled?: boolean
  onToggle: () => void
}) {
  return (
    <SettingRow {...row}>
      {(label) => <Switch {...label} checked={checked} disabled={disabled} onToggle={onToggle} />}
    </SettingRow>
  )
}
