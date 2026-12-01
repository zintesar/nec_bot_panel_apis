import { Injectable, MessageEvent } from '@nestjs/common';
import { Observable, Subject, interval, merge } from 'rxjs';
import { filter, map } from 'rxjs/operators';

@Injectable()
export class ChatStreamService {
  private readonly chatEvents$ = new Subject<{
    activityId: string;
    type: string;
    data: any;
  }>();

  /**
   * Emits a real-time chat event to any SSE subscribers listening on the given activityId.
   */
  emitChatEvent(activityId: string, type: string, data: any): void {
    if (!activityId) return;
    this.chatEvents$.next({ activityId, type, data });
  }

  /**
   * Returns an SSE Observable stream of new messages for a chat activity,
   * paired with a 25s heartbeat to keep proxies/browsers from closing idle connections.
   */
  getChatStream(activityId: string): Observable<MessageEvent> {
    const messages$ = this.chatEvents$.pipe(
      filter((event) => event.activityId === activityId),
      map(
        (event): MessageEvent => ({
          type: event.type,
          data: event.data,
        }),
      ),
    );

    const heartbeat$ = interval(25000).pipe(
      map(
        (): MessageEvent => ({
          type: 'heartbeat',
          data: { ts: Date.now() },
        }),
      ),
    );

    return merge(messages$, heartbeat$);
  }
}

