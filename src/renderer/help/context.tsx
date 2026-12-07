import type { HelpTopic } from '../../shared/help';
import { useI18n } from '../i18n';
import { Button, type Dispatch } from '../ui';

export function ContextHelp({ dispatch, topic, label = 'Help Center' }: {
  dispatch: Dispatch; topic?: HelpTopic; label?: string;
}) {
  const { t } = useI18n();
  return <Button onClick={() => void dispatch({ type: 'help:open', topic })}>{t(label)}</Button>;
}
