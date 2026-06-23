/**
 * Health module
 * Demonstrates module contract and registration pattern
 */

import { ModuleContract } from '../../shared/modules.js';

class HealthModule extends ModuleContract {
  constructor(deps) {
    super(deps);
  }

  registerRoutes(router) {
    router.get('/health', (req, res) => {
      res.status(200).json({
        status: 'ok',
        timestamp: new Date().toISOString(),
      });
    });
  }

  getPublicAPI() {
    return {
      checkHealth: () => ({
        status: 'ok',
        timestamp: new Date().toISOString(),
      }),
    };
  }
}

export default HealthModule;
