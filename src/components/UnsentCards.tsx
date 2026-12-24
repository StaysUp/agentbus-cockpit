import { UnsentText } from '../data/unsent';
import { CardHead } from './ConnectStep';
import { Button } from './Controls';
import { CopyButton } from './Icons';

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
  return (
    <>
      {list.map((u) => (
        <div className="connect-step" key={u.id}>
          <CardHead name={`For ${u.title}`} ok={false} state={u.sent?.maybe ? 'may not have been sent' : 'not sent'} detail={detail?.(u)}>
            <CopyButton text={u.text} />
            {onPutBack && (
              <Button kind="link" className="unsent-back" onClick={() => onPutBack(u)}>
                Put back
              </Button>
            )}
            <Button kind="link" className="unsent-dismiss" onClick={() => onDismiss?.(u)}>
              Dismiss
            </Button>
          </CardHead>
          <div className="ctx-text">{u.text}</div>
        </div>
      ))}
    </>
  );
}
