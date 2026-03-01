import { buildOptimizeCandidates } from '../planner/optimizer';
import type { PlannerState } from '../planner/types';

interface OptimizeWorkerRequest {
  state: PlannerState;
}

interface OptimizeWorkerResponse {
  candidates?: ReturnType<typeof buildOptimizeCandidates>;
  error?: string;
}

self.onmessage = (event: MessageEvent<OptimizeWorkerRequest>): void => {
  try {
    const candidates = buildOptimizeCandidates(event.data.state);
    const response: OptimizeWorkerResponse = { candidates };
    self.postMessage(response);
  } catch (error) {
    const response: OptimizeWorkerResponse = {
      error: error instanceof Error ? error.message : 'Optimizer worker failed.',
    };
    self.postMessage(response);
  }
};
