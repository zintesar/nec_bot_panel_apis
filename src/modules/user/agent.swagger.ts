import { applyDecorators } from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import {
  CreateAgentDto,
  UpdateAgentDto,
  MakerCheckerActionDto,
} from '../../dto/agent.dto';

/**
 * Swagger documentation decorator for GET agent profile list
 */
export function ApiGetAgentProfileListDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get paginated agent profile list with workload stats and latest chat activity',
    }),
    ApiResponse({
      status: 200,
      description: 'Agent profile list retrieved successfully',
    }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for GET authenticated agent profile
 */
export function ApiGetAgentProfileByIdDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get authenticated agent profile with active and recent chats from JWT token',
      description:
        'Retrieves the currently authenticated agent profile along with active and recent chat activity statistics extracted from the JWT Bearer token.',
    }),
    ApiResponse({
      status: 200,
      description: 'Agent profile retrieved successfully',
    }),
    ApiResponse({
      status: 401,
      description: 'Unauthorized - Missing or invalid JWT token',
    }),
    ApiResponse({ status: 404, description: 'Agent profile not found' }),
  );
}

/**
 * Swagger documentation decorator for Maker: POST submit agent creation
 */
export function ApiCreateAgentDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Maker: Submit request to create a new agent (staged in User_Temp for checker approval)',
      description:
        'Validates agent info, hashes password, and creates a PENDING record in User_Temp with audit timestamps. Requires checker approval before agent is committed to active Users.',
    }),
    ApiBody({ type: CreateAgentDto }),
    ApiResponse({
      status: 201,
      description: 'Agent creation request staged in User_Temp successfully',
    }),
    ApiResponse({ status: 400, description: 'Validation error or agent already exists' }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Maker: PUT submit agent update
 */
export function ApiUpdateAgentDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Maker: Submit request to update an existing agent (staged in User_Temp for checker approval)',
      description:
        'Validates target agent, hashes new password if provided, and creates an UPDATE record in User_Temp. Requires checker approval before applied to active Users.',
    }),
    ApiParam({ name: 'id', description: 'UUID of the agent to update' }),
    ApiBody({ type: UpdateAgentDto }),
    ApiResponse({
      status: 200,
      description: 'Agent update request staged in User_Temp successfully',
    }),
    ApiResponse({ status: 404, description: 'Agent not found' }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Maker: DELETE submit agent deletion
 */
export function ApiDeleteAgentDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Maker: Submit request to delete an existing agent (staged in User_Temp for checker approval)',
      description:
        'Verifies agent exists and stages a DELETE record in User_Temp. Requires checker approval before agent is removed from active Users.',
    }),
    ApiParam({ name: 'id', description: 'UUID of the agent to delete' }),
    ApiBody({ type: MakerCheckerActionDto, required: false }),
    ApiResponse({
      status: 200,
      description: 'Agent deletion request staged in User_Temp successfully',
    }),
    ApiResponse({ status: 404, description: 'Agent not found' }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Maker: GET my pending maker-checker requests
 */
export function ApiMyPendingMakerCheckerDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Maker: List pending agent requests submitted by the logged-in user',
      description:
        'Retrieves paginated list of PENDING maker-checker staging records created by the authenticated user.',
    }),
    ApiResponse({
      status: 200,
      description: 'My pending requests retrieved successfully',
    }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Checker: GET others pending maker-checker requests
 */
export function ApiOthersPendingMakerCheckerDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Checker: List pending agent requests submitted by other users awaiting approval',
      description:
        'Retrieves paginated list of PENDING maker-checker staging records created by other users that the authenticated user can approve or reject.',
    }),
    ApiResponse({
      status: 200,
      description: 'Others pending requests retrieved successfully',
    }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Checker: GET pending maker-checker queue
 */
export function ApiPendingMakerCheckerDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'List pending agent requests in User_Temp (determines "my" vs "other" from JWT token)',
      description:
        'Retrieves paginated list of PENDING maker-checker staging records. Automatically determines from the Bearer token whether each request is "my" request (is_my_request=true, can_approve=false) or "other" (is_my_request=false, can_approve=true), and categorizes them into my_pending and others_pending.',
    }),
    ApiResponse({
      status: 200,
      description: 'Pending maker-checker queue retrieved successfully with token-based ownership flags',
    }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Checker: POST approve request
 */
export function ApiApproveAgentDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Checker: Approve agent request (applies staged change to Users and records audit metadata)',
      description:
        'Enforces maker !== checker. Commits CREATE, UPDATE, or DELETE to the active Users table and updates User_Temp with approved_by and approved_at.',
    }),
    ApiParam({ name: 'tempId', description: 'UUID of the User_Temp staging record' }),
    ApiResponse({
      status: 200,
      description: 'Agent request successfully approved and committed to Users table',
    }),
    ApiResponse({ status: 400, description: 'Maker cannot approve own request or request already processed' }),
    ApiResponse({ status: 404, description: 'Pending request not found' }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

/**
 * Swagger documentation decorator for Checker: POST reject request
 */
export function ApiRejectAgentDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Checker: Reject agent request (marks User_Temp as REJECTED without modifying Users table)',
      description:
        'Marks the User_Temp record as REJECTED with reviewer identity and optional rejection reason. Active Users table remains untouched.',
    }),
    ApiParam({ name: 'tempId', description: 'UUID of the User_Temp staging record' }),
    ApiBody({ type: MakerCheckerActionDto, required: false }),
    ApiResponse({
      status: 200,
      description: 'Agent request rejected',
    }),
    ApiResponse({ status: 400, description: 'Request already processed' }),
    ApiResponse({ status: 404, description: 'Pending request not found' }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}


