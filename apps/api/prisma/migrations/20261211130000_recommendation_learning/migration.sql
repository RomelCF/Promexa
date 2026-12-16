CREATE TABLE "recommendation_impressions" (
    "id" TEXT NOT NULL,
    "viewer_id" TEXT NOT NULL,
    "candidate_id" TEXT NOT NULL,
    "mutual_count" INTEGER NOT NULL DEFAULT 0,
    "tag_similarity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "location_match" BOOLEAN NOT NULL DEFAULT false,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "model_version" VARCHAR(100) NOT NULL,
    "model_mode" VARCHAR(20) NOT NULL,
    "outcome" VARCHAR(20),
    "labeled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendation_impressions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recommendation_model_state" (
    "id" TEXT NOT NULL,
    "model_version" VARCHAR(100) NOT NULL,
    "coefficients" JSONB NOT NULL,
    "intercept" DOUBLE PRECISION NOT NULL,
    "trained_samples" INTEGER NOT NULL,
    "positive_samples" INTEGER NOT NULL,
    "negative_samples" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recommendation_model_state_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "friendships" ADD COLUMN "recommendationImpressionId" TEXT;

CREATE UNIQUE INDEX "friendships_recommendation_impression_id_key"
ON "friendships"("recommendationImpressionId");
CREATE INDEX "friendships_addresseeId_status_idx"
ON "friendships"("addresseeId", "status");
CREATE INDEX "recommendation_impressions_outcome_labeled_at_idx"
ON "recommendation_impressions"("outcome", "labeled_at");
CREATE INDEX "recommendation_impressions_viewer_id_candidate_id_created_at_idx"
ON "recommendation_impressions"("viewer_id", "candidate_id", "created_at");

ALTER TABLE "friendships" ADD CONSTRAINT "friendships_recommendationImpressionId_fkey"
FOREIGN KEY ("recommendationImpressionId") REFERENCES "recommendation_impressions"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "recommendation_impressions" ADD CONSTRAINT "recommendation_impressions_viewer_id_fkey"
FOREIGN KEY ("viewer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recommendation_impressions" ADD CONSTRAINT "recommendation_impressions_candidate_id_fkey"
FOREIGN KEY ("candidate_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
