import { ModuleContract } from '../../shared/modules.js';
import { OutboxRepository } from './repository.js';
import { OutboxService } from './service.js';

class OutboxModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new OutboxRepository(deps.db);
    this.service = new OutboxService({ repo: this.repo, defaultProducerService: 'outbox' });
  }

  registerRoutes() {
    // No public HTTP routes in the assignment MVP.
  }

  getPublicAPI() {
    return {
      enqueue: (event) => this.service.enqueue(event),
      registerConsumer: (topic, eventType, handler, options) =>
        this.service.registerConsumer(topic, eventType, handler, options),
      dispatchPending: (options) => this.service.dispatchPending(options),
      transactionalAppend: (db, event, work) => this.service.transactionalAppend(db, event, work),
    };
  }
}

export default OutboxModule;
