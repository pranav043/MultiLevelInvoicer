import { ModuleContract } from '../../shared/modules.js';
import { ServiceTrustRepository } from './repository.js';
import { ServiceTrustService } from './service.js';
import { SERVICE_PRINCIPAL_DEFINITIONS } from '../access-control/definitions.js';

class ServiceTrustModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new ServiceTrustRepository(deps.db);
    this.service = new ServiceTrustService({ repo: this.repo });
    this.repo.seedServiceCatalog(SERVICE_PRINCIPAL_DEFINITIONS);
  }

  setAccessControlApi(accessControlApi) {
    this.service.setAccessControlApi(accessControlApi);
  }

  setAuditApi(auditApi) {
    this.service.setAuditApi(auditApi);
  }

  registerRoutes() {
    // Internal-only seam. No public HTTP surface.
  }

  getPublicAPI() {
    return {
      createInternalCallContext: (input) => this.service.createInternalCallContext(input),
      rejectPublicServiceHeaders: (headers) => this.service.rejectPublicServiceHeaders(headers),
      authorizeInternalCall: (input) => this.service.authorizeInternalCall(input),
      isActive: (serviceName) => this.repo.isActive(serviceName),
      seedServiceCatalog: (definitions) => this.repo.seedServiceCatalog(definitions),
    };
  }
}

export default ServiceTrustModule;
