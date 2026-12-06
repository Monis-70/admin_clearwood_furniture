'use client';

import { Slot } from 'radix-ui';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ElementType,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

import { lazyModule, preload } from '@/lib/lazy-module';
import { notifyError } from '@/lib/notify';

import type * as Parts from './dropdown-menu-impl';

type MenuParts = typeof Parts;

/**
 * The account menu, every row's actions and the column menu put a trigger on nearly every page,
 * but the Radix menu behind them (positioning, focus and dismiss layers) is only needed once a menu
 * opens. So it loads on first use (ADM-57; with the tooltip bubble, about 31 KB gzip off every list
 * page's first load): until then each trigger is a plain button with the closed-menu ARIA; hovering
 * or focusing it fetches the code, and pressing it (main button, Enter, Space or ArrowDown) mounts
 * the real menu, already open. From then on that menu is the Radix one. Same parts and props.
 */
const menuCode = lazyModule<MenuParts>(() => import('./dropdown-menu-impl'));

interface MenuState {
  /** The Radix parts, once this menu has opened for the first time. */
  parts: MenuParts | undefined;
  press(keyboard: boolean, trigger: HTMLElement): void;
  /** True once, right after a keyboard press opened the menu. */
  takeKeyboardOpen(): boolean;
}

const MenuContext = createContext<MenuState | null>(null);

function useMenu(part: string): MenuState {
  const menu = useContext(MenuContext);
  if (!menu) throw new Error(`<${part}> must be inside <DropdownMenu>`);
  return menu;
}

function useParts(part: string): MenuParts {
  const { parts } = useMenu(part);
  if (!parts) throw new Error(`<${part}> must be inside <DropdownMenuContent>`);
  return parts;
}

function DropdownMenu({ children, ...props }: ComponentProps<MenuParts['DropdownMenu']>) {
  const [pressed, setPressed] = useState(false);
  const [parts, setParts] = useState<MenuParts | undefined>(undefined);
  const keyboardOpen = useRef(false);
  const pressedOn = useRef<HTMLElement | null>(null);
  const wanted = pressed || props.open === true || props.defaultOpen === true;
  const loading = wanted && !parts;
  const { onOpenChange } = props;

  /** Takes back an open that is still loading, as the open menu would have been dismissed. */
  const cancel = useCallback(() => {
    keyboardOpen.current = false;
    setPressed(false);
    onOpenChange?.(false);
  }, [onOpenChange]);

  useEffect(() => {
    if (!loading) return;
    let active = true;
    menuCode.load().then(
      (loaded) => {
        if (active) setParts(loaded);
      },
      (error: unknown) => {
        if (!active) return;
        cancel();
        notifyError(error, 'Could not open the menu');
      },
    );
    // Until the code arrives: Escape, a press or focus anywhere but this trigger (another menu's
    // too), cancels, so a late menu never opens over what the user did next.
    const elsewhere = (target: EventTarget | null) =>
      !(target instanceof Node && pressedOn.current?.contains(target));
    const dismissIfElsewhere = (event: Event) => {
      if (elsewhere(event.target)) cancel();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    document.addEventListener('pointerdown', dismissIfElsewhere, true);
    document.addEventListener('focusin', dismissIfElsewhere, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      active = false;
      document.removeEventListener('pointerdown', dismissIfElsewhere, true);
      document.removeEventListener('focusin', dismissIfElsewhere, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [loading, cancel]);

  const menu: MenuState = {
    parts,
    press(keyboard, trigger) {
      // A second press while it loads takes it back, as a press on an open menu closes it.
      if (loading) {
        cancel();
        return;
      }
      keyboardOpen.current = keyboard;
      pressedOn.current = trigger;
      onOpenChange?.(true);
      // A controlled menu opens when its owner says so; the effect above then loads it.
      if (props.open !== undefined) return;
      setPressed(true);
      if (menuCode.current) setParts(menuCode.current);
    },
    takeKeyboardOpen() {
      const opened = keyboardOpen.current;
      keyboardOpen.current = false;
      return opened;
    },
  };

  const Root = parts?.DropdownMenu;
  return (
    <MenuContext.Provider value={menu}>
      {Root ? (
        <Root {...props} defaultOpen={pressed || props.defaultOpen === true}>
          {children}
        </Root>
      ) : (
        children
      )}
    </MenuContext.Provider>
  );
}

function DropdownMenuTrigger({
  asChild,
  disabled,
  onPointerEnter,
  onFocus,
  onPointerDown,
  onKeyDown,
  ...props
}: ComponentProps<MenuParts['DropdownMenuTrigger']>) {
  const menu = useMenu('DropdownMenuTrigger');
  if (menu.parts) {
    const Trigger = menu.parts.DropdownMenuTrigger;
    return (
      <Trigger
        asChild={asChild}
        disabled={disabled}
        onPointerEnter={onPointerEnter}
        onFocus={onFocus}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        {...props}
      />
    );
  }
  const Comp: ElementType = asChild ? Slot.Root : 'button';
  return (
    <Comp
      type="button"
      aria-haspopup="menu"
      aria-expanded={false}
      data-state="closed"
      data-disabled={disabled ? '' : undefined}
      disabled={disabled}
      data-slot="dropdown-menu-trigger"
      {...props}
      onPointerEnter={(event: PointerEvent<HTMLButtonElement>) => {
        onPointerEnter?.(event);
        preload(menuCode);
      }}
      onFocus={(event: FocusEvent<HTMLButtonElement>) => {
        onFocus?.(event);
        preload(menuCode);
      }}
      onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
        onPointerDown?.(event);
        // The press the Radix trigger answers: the main button, not Ctrl (a macOS right-click).
        if (event.defaultPrevented || disabled || event.button !== 0 || event.ctrlKey) return;
        // Keeps focus off the trigger so the menu can take it, as the Radix trigger does.
        event.preventDefault();
        menu.press(false, event.currentTarget);
      }}
      onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || disabled) return;
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
          // Also stops the browser turning Enter or Space into a click.
          event.preventDefault();
          menu.press(true, event.currentTarget);
        }
      }}
    />
  );
}

function DropdownMenuContent({
  onFocus,
  ...props
}: ComponentProps<MenuParts['DropdownMenuContent']>) {
  const menu = useMenu('DropdownMenuContent');
  if (!menu.parts) return null;
  const Content = menu.parts.DropdownMenuContent;
  return (
    <Content
      {...props}
      onFocus={(event) => {
        onFocus?.(event);
        // Opening focuses the menu itself, and Radix moves on to the first item after a keyboard
        // press. The press that loaded this menu came before the menu could watch the keyboard,
        // so the first item is focused here, once.
        if (event.target !== event.currentTarget || !menu.takeKeyboardOpen()) return;
        event.currentTarget
          .querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])')
          ?.focus({ preventScroll: true });
      }}
    />
  );
}

function DropdownMenuGroup(props: ComponentProps<MenuParts['DropdownMenuGroup']>) {
  const { DropdownMenuGroup: Group } = useParts('DropdownMenuGroup');
  return <Group {...props} />;
}

function DropdownMenuItem(props: ComponentProps<MenuParts['DropdownMenuItem']>) {
  const { DropdownMenuItem: Item } = useParts('DropdownMenuItem');
  return <Item {...props} />;
}

function DropdownMenuCheckboxItem(props: ComponentProps<MenuParts['DropdownMenuCheckboxItem']>) {
  const { DropdownMenuCheckboxItem: CheckboxItem } = useParts('DropdownMenuCheckboxItem');
  return <CheckboxItem {...props} />;
}

function DropdownMenuLabel(props: ComponentProps<MenuParts['DropdownMenuLabel']>) {
  const { DropdownMenuLabel: Label } = useParts('DropdownMenuLabel');
  return <Label {...props} />;
}

function DropdownMenuSeparator(props: ComponentProps<MenuParts['DropdownMenuSeparator']>) {
  const { DropdownMenuSeparator: Separator } = useParts('DropdownMenuSeparator');
  return <Separator {...props} />;
}

function DropdownMenuSub(props: ComponentProps<MenuParts['DropdownMenuSub']>) {
  const { DropdownMenuSub: Sub } = useParts('DropdownMenuSub');
  return <Sub {...props} />;
}

function DropdownMenuSubTrigger(props: ComponentProps<MenuParts['DropdownMenuSubTrigger']>) {
  const { DropdownMenuSubTrigger: SubTrigger } = useParts('DropdownMenuSubTrigger');
  return <SubTrigger {...props} />;
}

function DropdownMenuSubContent(props: ComponentProps<MenuParts['DropdownMenuSubContent']>) {
  const { DropdownMenuSubContent: SubContent } = useParts('DropdownMenuSubContent');
  return <SubContent {...props} />;
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
};
