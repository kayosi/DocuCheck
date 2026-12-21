"use client";

import { useState, useTransition } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";

import { createTelegramCodeAction, unlinkTelegramAction } from "../actions";

export function TelegramLink({ linked, botName }: { linked: boolean; botName: string | null }) {
  const [code, setCode] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isLinked, setLinked] = useState(linked);
  const [pending, start] = useTransition();

  const connect = () =>
    start(async () => {
      const result = await createTelegramCodeAction();
      if (result.ok) {
        setCode(result.data);
        setMessage(null);
      } else {
        setMessage(result.message);
      }
    });
  const disconnect = () =>
    start(async () => {
      const result = await unlinkTelegramAction();
      if (result.ok) {
        setLinked(false);
        setCode(null);
      } else {
        setMessage(result.message);
      }
    });

  return (
    <Card>
      <CardHeader
        title="Telegram notices"
        description="Get new files, booking confirmations, deadline warnings, messages and claims in Telegram."
      />
      <CardBody className="space-y-4">
        {message ? <Alert tone="danger">{message}</Alert> : null}
        {isLinked ? (
          <>
            <p>Telegram is connected.</p>
            <Button variant="secondary" onClick={disconnect} disabled={pending}>
              Disconnect Telegram
            </Button>
          </>
        ) : code ? (
          <div className="space-y-2">
            <p>
              Open {botName ? `@${botName}` : "the Academic Tools Hub bot"} in Telegram and send this
              message within 15 minutes:
            </p>
            <p className="rounded-control bg-subtle px-3 py-2 font-mono text-lg select-all">
              /start {code}
            </p>
            <p className="text-sm text-ink-muted">
              Reload this page afterwards to see the connection.
            </p>
          </div>
        ) : (
          <Button onClick={connect} disabled={pending}>
            Connect Telegram
          </Button>
        )}
      </CardBody>
    </Card>
  );
}
