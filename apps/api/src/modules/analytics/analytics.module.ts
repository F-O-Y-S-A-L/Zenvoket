import { Controller, Get, Module, Query, Req, UseGuards } from "@nestjs/common";
import { InjectModel, MongooseModule } from "@nestjs/mongoose";
import { ApiTags } from "@nestjs/swagger";
import type { Model } from "mongoose";
import {
  JwtAuthGuard,
  parseIsoDateOrThrow,
  parsePositiveIntOrDefault,
  RequireWorkspaceRole,
  SecurityModelsImport,
  WorkspaceRoleGuard,
  type AuthedRequest,
} from "../../common/security.js";
import {
  AuditLogSchema,
  DeliveryAttemptSchema,
  DeliverySchema,
  EventSchema,
} from "../../schemas/index.js";

@ApiTags("analytics")
@Controller()
@UseGuards(JwtAuthGuard, WorkspaceRoleGuard)
@RequireWorkspaceRole("Viewer")
export class AnalyticsController {
  constructor(
    @InjectModel("Event")
    private readonly eventModel: Model<Record<string, unknown>>,
    @InjectModel("Delivery")
    private readonly deliveryModel: Model<Record<string, unknown>>,
    @InjectModel("DeliveryAttempt")
    private readonly attemptModel: Model<Record<string, unknown>>,
    @InjectModel("AuditLog")
    private readonly auditModel: Model<Record<string, unknown>>,
  ) {}

  @Get("analytics/overview")
  async overview(
    @Req() req: AuthedRequest,
    @Query("from") fromRaw?: string,
    @Query("to") toRaw?: string,
  ) {
    const workspaceId = req.auth!.workspaceId!;
    const fromDate = parseIsoDateOrThrow(fromRaw, "from");
    const toDate = parseIsoDateOrThrow(toRaw, "to");
    const createdFilter =
      fromDate || toDate
        ? {
            ...(fromDate ? { $gte: fromDate } : {}),
            ...(toDate ? { $lte: toDate } : {}),
          }
        : undefined;

    const baseFilter: Record<string, unknown> = { workspaceId };
    if (createdFilter) baseFilter.createdAt = createdFilter;

    const [totalEvents, totalDeliveries, succeeded, dlq, attemptsRaw] =
      await Promise.all([
        this.eventModel.countDocuments(baseFilter),
        this.deliveryModel.countDocuments(baseFilter),
        this.deliveryModel.countDocuments({
          ...baseFilter,
          status: "succeeded",
        }),
        this.deliveryModel.countDocuments({ ...baseFilter, status: "dlq" }),
        this.attemptModel.find(baseFilter, { durationMs: 1 }).lean(),
      ]);
    const attempts = attemptsRaw as unknown as Array<{ durationMs: number }>;
    const sorted = attempts.map((a) => a.durationMs).sort((a, b) => a - b);
    const p95 = sorted.length
      ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
      : 0;
    return {
      overview: {
        totalEvents,
        totalDeliveries,
        succeededDeliveries: succeeded,
        dlqDeliveries: dlq,
        p95LatencyMs: p95,
      },
    };
  }

  @Get("audit-logs")
  async auditLogs(
    @Req() req: AuthedRequest,
    @Query("cursor") cursor?: string,
    @Query("limit") limitRaw?: string,
  ) {
    const query: Record<string, unknown> = {
      workspaceId: req.auth!.workspaceId!,
    };
    const cursorDate = parseIsoDateOrThrow(cursor, "cursor");
    if (cursorDate) query.createdAt = { $lt: cursorDate };
    const limit = parsePositiveIntOrDefault(limitRaw, 50, 100);
    const items = await this.auditModel
      .find(query, { _id: 0 })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return { items };
  }
}

@Module({
  imports: [
    SecurityModelsImport,
    MongooseModule.forFeature([
      { name: "Event", schema: EventSchema },
      { name: "Delivery", schema: DeliverySchema },
      { name: "DeliveryAttempt", schema: DeliveryAttemptSchema },
      { name: "AuditLog", schema: AuditLogSchema },
    ]),
  ],
  controllers: [AnalyticsController],
  providers: [JwtAuthGuard, WorkspaceRoleGuard],
})
export class AnalyticsModule {}
