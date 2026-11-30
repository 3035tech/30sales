import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { DROPDOWN_MENU_COLLISION_PADDING, DROPDOWN_MENU_SIDE_OFFSET } from './DropdownMenu.constants'
import './DropdownMenu.css'

export const DropdownMenuRoot = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger
export const DropdownMenuGroup = DropdownMenuPrimitive.Group

type DropdownMenuContentProps = ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
export const DropdownMenuContent = forwardRef<HTMLDivElement, DropdownMenuContentProps>(function DropdownMenuContent({ className = '', children, ...props }, ref) {
  return <DropdownMenuPrimitive.Portal>
    <DropdownMenuPrimitive.Content ref={ref} className={`ui-dropdown-menu-content ${className}`.trim()} sideOffset={DROPDOWN_MENU_SIDE_OFFSET} collisionPadding={DROPDOWN_MENU_COLLISION_PADDING} {...props}>
      {children}
    </DropdownMenuPrimitive.Content>
  </DropdownMenuPrimitive.Portal>
})

type DropdownMenuLabelProps = ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label>
export const DropdownMenuLabel = forwardRef<HTMLDivElement, DropdownMenuLabelProps>(function DropdownMenuLabel({ className = '', ...props }, ref) {
  return <DropdownMenuPrimitive.Label ref={ref} className={`ui-dropdown-menu-label ${className}`.trim()} {...props} />
})

type DropdownMenuItemProps = ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item>
export const DropdownMenuItem = forwardRef<HTMLDivElement, DropdownMenuItemProps>(function DropdownMenuItem({ className = '', ...props }, ref) {
  return <DropdownMenuPrimitive.Item ref={ref} className={`ui-dropdown-menu-item ${className}`.trim()} {...props} />
})

type DropdownMenuSeparatorProps = ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
export const DropdownMenuSeparator = forwardRef<HTMLDivElement, DropdownMenuSeparatorProps>(function DropdownMenuSeparator({ className = '', ...props }, ref) {
  return <DropdownMenuPrimitive.Separator ref={ref} className={`ui-dropdown-menu-separator ${className}`.trim()} {...props} />
})
