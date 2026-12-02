import type { HTMLAttributes } from 'react'
import './TabList.css'

type TabsProps = HTMLAttributes<HTMLDivElement>

export function Tabs({ className, ...props }: TabsProps) {
  return <div {...props} role="tablist" aria-orientation="horizontal" className={['ui-tabs', className].filter(Boolean).join(' ')} />
}
