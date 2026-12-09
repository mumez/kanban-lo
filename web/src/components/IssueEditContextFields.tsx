import { type Component, Show } from "solid-js";

interface Props {
  workingDir: string;
  specLevel: string;
  /** Choices from issues/_specLevels.json. null means free-text entry. */
  specLevels: string[] | null;
  pr: string;
  sessionId: string;
  flowType: string;
  /** Choices from issues/_flowTypes.json. null means free-text entry. */
  flowTypes: string[] | null;
  environment: string;
  onWorkingDir: (value: string) => void;
  onSpecLevel: (value: string) => void;
  onPr: (value: string) => void;
  onSessionId: (value: string) => void;
  onFlowType: (value: string) => void;
  onEnvironment: (value: string) => void;
}

/**
 * Dropdown choices. A saved value the file does not list is appended so the
 * select shows the value that will actually be saved.
 */
function withCurrentChoice(choices: readonly string[], current: string): string[] {
  return choices.includes(current) ? [...choices] : [...choices, current];
}

function choiceLabel(choice: string): string {
  return choice === "" ? "(none)" : choice;
}

/**
 * Working dir, spec level, PR URL, session id, flow type, and environment.
 * These exist only on an issue that has already been created, so the create
 * form never renders them.
 */
const IssueEditContextFields: Component<Props> = (props) => {
  return (
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div class="form-control">
        <label class="label py-0" for="issue-working-dir">
          <span class="label-text font-medium">Working Dir</span>
        </label>
        <input
          id="issue-working-dir"
          type="text"
          class="input input-bordered w-full"
          placeholder="/path/to/repo"
          value={props.workingDir}
          onInput={(e) => props.onWorkingDir(e.currentTarget.value)}
        />
      </div>

      <ChoiceField
        id="issue-spec-level"
        label="Spec Level"
        value={props.specLevel}
        choices={props.specLevels}
        onValue={props.onSpecLevel}
      />

      <div class="form-control sm:col-span-2">
        <label class="label py-0" for="issue-pr">
          <span class="label-text font-medium">PR URL</span>
        </label>
        <input
          id="issue-pr"
          type="text"
          class="input input-bordered w-full"
          placeholder="https://..."
          value={props.pr}
          onInput={(e) => props.onPr(e.currentTarget.value)}
        />
      </div>

      <div class="form-control sm:col-span-2">
        <label class="label py-0" for="issue-session-id">
          <span class="label-text font-medium">Session ID</span>
        </label>
        <input
          id="issue-session-id"
          type="text"
          class="input input-bordered w-full"
          placeholder="Agent session id"
          value={props.sessionId}
          onInput={(e) => props.onSessionId(e.currentTarget.value)}
        />
      </div>

      <ChoiceField
        id="issue-flow-type"
        label="Flow Type"
        value={props.flowType}
        choices={props.flowTypes}
        onValue={props.onFlowType}
        class="sm:col-span-2"
        placeholder="Workflow type"
      />

      <div class="form-control sm:col-span-2">
        <label class="label py-0" for="issue-environment">
          <span class="label-text font-medium">Environment</span>
        </label>
        <input
          id="issue-environment"
          type="text"
          class="input input-bordered w-full"
          placeholder="Agent execution environment"
          value={props.environment}
          onInput={(e) => props.onEnvironment(e.currentTarget.value)}
        />
      </div>
    </div>
  );
};

function ChoiceField(props: {
  id: string;
  label: string;
  value: string;
  /** null means free-text entry. An array, even an empty one, is a dropdown. */
  choices: string[] | null;
  onValue: (value: string) => void;
  class?: string;
  placeholder?: string;
}) {
  return (
    <div class={`form-control ${props.class ?? ""}`}>
      <label class="label py-0" for={props.id}>
        <span class="label-text font-medium">{props.label}</span>
      </label>
      <Show
        when={props.choices !== null}
        fallback={
          <input
            id={props.id}
            type="text"
            class="input input-bordered w-full"
            placeholder={props.placeholder}
            value={props.value}
            onInput={(e) => props.onValue(e.currentTarget.value)}
          />
        }
      >
        <select
          id={props.id}
          class="select select-bordered w-full"
          value={props.value}
          onChange={(e) => props.onValue(e.currentTarget.value)}
        >
          {withCurrentChoice(props.choices ?? [], props.value).map((choice) => (
            <option value={choice}>{choiceLabel(choice)}</option>
          ))}
        </select>
      </Show>
    </div>
  );
}

export default IssueEditContextFields;
