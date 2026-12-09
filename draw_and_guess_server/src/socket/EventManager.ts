type EventCallback<T = any> = (sender: string, data: T) => void;

export class EventManager {
    private callbacks = new Map<string, EventCallback[]>();

    on<T = any>(event: string, callback: EventCallback<T>) {
        if (!this.callbacks.has(event)) {
            this.callbacks.set(event, []);
        }

        this.callbacks.get(event)!.push(callback);
    }

    off(event: string, callback: EventCallback) {
        const callbacks = this.callbacks.get(event);
        if (!callbacks) return;

        const index = callbacks.indexOf(callback);
        if (index !== -1) {
            callbacks.splice(index, 1);
        }

        if (callbacks.length === 0) {
            this.callbacks.delete(event);
        }
    }

    emit<T = any>(sender: string, event: string, data: T) {
        this.callbacks.get(event)?.forEach(callback => {
            callback(sender, data);
        });
    }

    clear(event?: string) {
        if (event) {
            this.callbacks.delete(event);
        } else {
            this.callbacks.clear();
        }
    }
}
