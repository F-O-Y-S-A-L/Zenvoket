import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import {
  CurrentWorkspaceAccess,
  MinWorkspaceRole,
} from "../../common/decorators/auth.decorators.js";
import { NotFoundError } from "../../common/errors.js";
import {
  UserAuthGuard,
  WorkspaceAccessGuard,
} from "../../common/guards/auth.guards.js";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe.js";
import type {
  RequestWithContext,
  WorkspaceAccessContext,
} from "../../common/types.js";
import {
  updateTestReceiverConfigSchema,
  type UpdateTestReceiverConfigDto,
} from "./dto/test-receiver.dto.js";
import { TestReceiverService } from "./test-receiver.service.js";

@Controller("test-receiver")
export class TestReceiverController {
  constructor(
    @Inject(TestReceiverService)
    private readonly testReceiverService: TestReceiverService,
  ) {}

  @Get("captures")
  @UseGuards(UserAuthGuard, WorkspaceAccessGuard)
  @MinWorkspaceRole("Viewer")
  async listCaptures(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query("token") token?: string,
  ) {
    return this.testReceiverService.listCaptures(
      access.workspaceId,
      typeof token === "string" ? token : undefined,
    );
  }

  @Put("config")
  @UseGuards(UserAuthGuard, WorkspaceAccessGuard)
  @MinWorkspaceRole("Developer")
  async updateConfig(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(updateTestReceiverConfigSchema))
    dto: UpdateTestReceiverConfigDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return await this.testReceiverService.updateConfig(
        access.workspaceId,
        dto,
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return {
          error: "NotFound",
          message: "Test receiver not found in workspace",
        };
      }
      throw err;
    }
  }

  @Post(":token")
  async ingestTestWebhook(
    @Param("token") token: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.testReceiverService.receiveWebhook(token, req);

    if (result.ok === false) {
      res.status(404).json({
        error: "NotFound",
        message: result.message,
      });
      return;
    }

    res.status(result.status).type("application/json").send(result.body);
  }
}
