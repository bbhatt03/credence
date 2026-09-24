import { useState, type SubmitEvent } from 'react';

import { api, idempotencyKey } from '../api.ts';
import { useLocation } from '../router.tsx';
import { ActionFeedback, Button, Page, Select, TextArea, TextField, useAction } from '../ui.tsx';

export function ReportPage() {
  const { search } = useLocation();
  const [target, setTarget] = useState(search.get('agent') ?? '');
  const [category, setCategory] = useState('malicious_behaviour');
  const [description, setDescription] = useState('');
  const [contact, setContact] = useState('');
  const [website, setWebsite] = useState('');
  const action = useAction();

  const onSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    void action.run(async () => {
      const identifies = target.startsWith('agt_') ? { agent_id: target } : { cimd_url: target };
      await api(
        'POST',
        '/v1/abuse-reports',
        {
          ...identifies,
          category,
          description,
          ...(contact === '' ? {} : { reporter_contact: contact }),
          ...(website === '' ? {} : { website }),
        },
        { idempotencyKey: idempotencyKey() },
      );
      setDescription('');
      return 'Thank you — the report was received and will be reviewed.';
    });
  };

  return (
    <Page
      title="Report abuse"
      lead="Tell the registry about an agent that behaves badly. Please do not include request payloads, prompts or personal data."
    >
      <form onSubmit={onSubmit} className="form">
        <TextField
          label="Agent"
          info={
            "The agent's ID (it starts with agt_ and is shown on its directory page) or its client_id web address. You can find both in the Directory."
          }
          hint="An agent id (agt_…) or the agent's client_id URL."
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
          }}
          required
          maxLength={2048}
        />
        <Select
          label="Category"
          info={
            'Pick the closest match. “Impersonation” if it pretends to be someone else, “Spam” for excessive or unwanted requests.'
          }
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
          }}
        >
          <option value="impersonation">Impersonation</option>
          <option value="malicious_behaviour">Malicious behaviour</option>
          <option value="spam">Spam / excessive traffic</option>
          <option value="data_misuse">Data misuse</option>
          <option value="other">Other</option>
        </Select>
        <TextArea
          label="What happened?"
          info={
            "Describe what the agent did, when, and where. Please don't paste passwords, private data or full request logs."
          }
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
          }}
          required
          maxLength={2000}
          rows={5}
        />
        <TextField
          label="Your contact (optional)"
          info={
            'Optional email address in case the registry needs more details from you. It is never published.'
          }
          type="email"
          hint="Only used if we need more information."
          value={contact}
          onChange={(e) => {
            setContact(e.target.value);
          }}
          maxLength={254}
        />
        <div className="honeypot" aria-hidden="true">
          <label htmlFor="website">Website</label>
          <input
            id="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => {
              setWebsite(e.target.value);
            }}
          />
        </div>
        <Button type="submit" busy={action.busy}>
          Send report
        </Button>
        <ActionFeedback error={action.error} message={action.message} />
      </form>
    </Page>
  );
}
