import { Button, Tooltip } from "antd";
import type { ButtonProps } from "antd";
import { forwardRef, type ReactNode } from "react";

/** Compact icon-only control with one accessible name and tooltip text.

  `active` marks the selected half of a toggle pair (for example the current
  figure column layout) and renders the selected style. A disabled native
  button receives neither pointer nor keyboard events, so it is wrapped in a
  focusable span that owns the tooltip; the disabled button lets pointer events
  pass through to that span.
*/
export type IconButtonProps = Omit<
  ButtonProps,
  "children" | "size" | "type" | "danger" | "icon"
> & {
  /** Text used as both the accessible name and the hover/focus tooltip. */
  label: string;
  /** Tighter 24px control for photo thumbnails; the default is 28px. */
  compact?: boolean;
  danger?: boolean;
  active?: boolean;
  children: ReactNode;
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, compact = false, danger = false, active, className, children, disabled, ...rest },
  ref,
) {
  const classes = [
    "compact-icon-button",
    compact ? "compact-icon-button--compact" : "",
    active === true ? "compact-icon-button--active" : "",
    danger ? "compact-icon-button--danger" : "",
    className ?? "",
  ]
    .filter((entry) => entry !== "")
    .join(" ");

  const button = (
    <Button
      ref={ref}
      type="text"
      size="small"
      className={classes}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      {...rest}
    >
      {children}
    </Button>
  );

  return (
    <Tooltip title={label} trigger={["hover", "focus"]}>
      {disabled === true ? (
        <span className="compact-icon-button__disabled" tabIndex={0} aria-label={label}>
          {button}
        </span>
      ) : (
        button
      )}
    </Tooltip>
  );
});
