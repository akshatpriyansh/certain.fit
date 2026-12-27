type HomeChoicesProps = {
  label: string;
  items: { name: string }[];
  active: number;
  onChange: (index: number) => void;
};

export default function HomeChoices({ label, items, active, onChange }: HomeChoicesProps) {
  return (
    <div className="home-choices" role="group" aria-label={label}>
      {items.map(({ name }, index) => (
        <button type="button" key={name} aria-pressed={index === active} onClick={() => onChange(index)}>
          {name}
        </button>
      ))}
    </div>
  );
}
