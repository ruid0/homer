import { taskKind, taskKindValues, type Repeat } from "@homer/shared";
import { Field } from "./Field";
import { inputClass } from "./ui";
import { copy } from "../copy";

type Props = { repeat: Repeat | null; value: string; onChange: (value: string) => void };

// Blank is no label: the repeat then decides, and the first choice says what that comes to.
export const KindField = ({ repeat, value, onChange }: Props) => (
  <Field label={copy.taskForm.kind}>
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{copy.taskForm.automaticKind[taskKind({ kind: null, repeat })]}</option>
      {taskKindValues.map((kind) => (
        <option key={kind} value={kind}>
          {copy.schedule.kinds[kind]}
        </option>
      ))}
    </select>
  </Field>
);
