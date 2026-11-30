#!/bin/sh
# Deploys the Firebase site to Cloud Run from this folder (backend.json must say "firebase").
# Needs gcloud, signed in, on a project with billing. Nothing secret is built in: the service
# runs as its own service account, and Cloud Run supplies that account's credentials.
#   PROJECT=my-project FIRST_EDITOR=you@example.com scripts/deploy-cloud-run.sh
# Optional: REGION (default europe-west1), SERVICE (default places-weve-been)
set -eu
: "${PROJECT:?Set PROJECT to your Firebase project id}"
: "${FIRST_EDITOR:?Set FIRST_EDITOR to the email of the first editor}"
REGION=${REGION:-europe-west1}
SERVICE=${SERVICE:-places-weve-been}
ACCOUNT="$SERVICE-run@$PROJECT.iam.gserviceaccount.com"
BUCKET=$(node -p "require('./backend.json').firebase.storageBucket")

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com --project "$PROJECT"
gcloud iam service-accounts describe "$ACCOUNT" --project "$PROJECT" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$SERVICE-run" --display-name "$SERVICE on Cloud Run" --project "$PROJECT"

# Firestore, the photo bucket, and signing visitors in (createSessionCookie needs firebaseauth.admin)
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$ACCOUNT" --role roles/datastore.user --condition=None >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$ACCOUNT" --role roles/firebaseauth.admin --condition=None >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$ACCOUNT" --role roles/storage.objectAdmin >/dev/null

# The site checks who's signed in itself, so Cloud Run must let everyone reach it.
# HOST=0.0.0.0 so Cloud Run can reach the container from outside.
# --update-env-vars adds to or changes these two and keeps any other variables the service has.
gcloud run deploy "$SERVICE" --source . --project "$PROJECT" --region "$REGION" \
  --service-account "$ACCOUNT" --allow-unauthenticated \
  --update-env-vars "HOST=0.0.0.0,FIREBASE_FIRST_EDITOR=$FIRST_EDITOR"
