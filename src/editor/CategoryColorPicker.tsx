/** Colour choice for a category: Okabe–Ito swatches, "no colour" and a custom colour input. */
import { CATEGORY_SWATCHES, contrastOnWhite } from '../model/categories';
import { Icon } from './icons';

export function CategoryColorPicker({ value, onChange, allowNone = true, label = 'Category colour' }: {
  value?: string;
  /** Offer "no colour" (default). Tags always have a colour. */
  allowNone?: boolean;
  label?: string;
  /** `live`: the custom colour input is being dragged (callers may merge these into one undo step). */
  onChange: (color: string | undefined, live?: boolean) => void;
}) {
  const custom = value && !CATEGORY_SWATCHES.some((s) => s.color === value);
  return (
    <div className="cpick">
      <div className="cpick-row" role="radiogroup" aria-label={label}>
        {allowNone && <button type="button" role="radio" aria-checked={!value} className={`swatch none${!value ? ' on' : ''}`}
          title="No colour (default ink)" onClick={() => onChange(undefined)} />}
        {CATEGORY_SWATCHES.map((s) => (
          <button type="button" key={s.color} role="radio" aria-checked={value === s.color} className={`swatch${value === s.color ? ' on' : ''}`}
            style={{ background: s.color }} title={`${s.name} ${s.color}`} onClick={() => onChange(s.color)}>
            {value === s.color && <Icon name="check" size={12} />}
          </button>
        ))}
        <label className={`swatch custom${custom ? ' on' : ''}`} title="Custom colour…" style={custom ? { background: value } : undefined}>
          {!custom && <Icon name="palette" size={14} />}
          <input type="color" value={value ?? '#0072b2'} aria-label="Custom colour" onChange={(e) => onChange(e.target.value, true)} />
        </label>
      </div>
      {value && contrastOnWhite(value) < 2 && <div className="hint warn-text">This colour is light: thin symbol lines may be hard to see on white.</div>}
    </div>
  );
}
