/**
 * Module registry and composition
 * Manages module initialization and dependency injection
 */

export class ModuleRegistry {
  constructor() {
    this.modules = new Map();
  }

  register(name, moduleFactory) {
    if (this.modules.has(name)) {
      throw new Error(`Module '${name}' is already registered`);
    }
    this.modules.set(name, moduleFactory);
  }

  get(name) {
    const factory = this.modules.get(name);
    if (!factory) {
      throw new Error(`Module '${name}' is not registered`);
    }
    return factory;
  }

  getAll() {
    return Array.from(this.modules.values());
  }

  has(name) {
    return this.modules.has(name);
  }
}

/**
 * Module interface contract
 * All modules must implement this structure
 */
export class ModuleContract {
  /**
   * Initialize module with dependencies
   * @param {Object} deps - Dependency injection object
   */
  constructor(deps) {
    this.deps = deps;
  }

  /**
   * Register routes (called by server during setup)
   * @param {Express.Router} _router - Express router
   */
  registerRoutes(_router) {
    throw new Error('registerRoutes() must be implemented');
  }

  /**
   * Get public API methods (for inter-module calls)
   * @returns {Object} Public API
   */
  getPublicAPI() {
    throw new Error('getPublicAPI() must be implemented');
  }
}

export default ModuleRegistry;
