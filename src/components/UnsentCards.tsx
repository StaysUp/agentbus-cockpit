import { UnsentText } from '../data/unsent';
import { Button } from './Controls';
import { CopyButton, Status } from './Icons';
import { Row, Rows } from './Row';

// The messages not sent when a sign-in ended (data/unsent.ts), each with what
// it was for: on the connect screen, and over the message box for one whose
// box another text went back to.
export function UnsentCards<T extends UnsentText>({
  list,
  detail,
  onPutBack,
  onDismiss,
}: {
  list: T[];
  detail?: (u: T) => string | undefined;
  onPutBack?: (u: T) => void;
  onDismiss?: (u: T) => void;
}) {
  if (list.length === 0) return null;
  return (
    <Rows label="Messages not sent">
      {list.map((u) => (
        <Row
          key={u.id}
          name={
            <>
              For <bdi>{u.title}</bdi>
            </>
          }
          status={<Status state="needs" reason={u.sent?.maybe ? 'May not have been sent' : 'Not sent'} />}
          line={[u.sent?.maybe && 'May not have been sent', detail?.(u)].filter(Boolean).join(' · ')}
          actions={
            <>
              <CopyButton text={u.text} onScreen />
              {onPutBack && (
                <Button kind="link" className="unsent-back" onClick={() => onPutBack(u)}>
                  Put back
                </Button>
              )}
              <Button kind="link" className="unsent-dismiss" onClick={() => onDismiss?.(u)}>
                Dismiss
              </Button>
            </>
          }
        >
          <div dir="auto" className="ctx-text">{u.text}</div>
        </Row>
      ))}
    </Rows>
  );
}
