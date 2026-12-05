"use client";

type SwitchProps = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

export function Switch({ checked, onCheckedChange, ...props }: SwitchProps) {
  return (
    <span className="dtc-switch">
      <input
        {...props}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onCheckedChange(event.currentTarget.checked)}
      />
      <span className="dtc-switch-track" aria-hidden="true" />
    </span>
  );
}
