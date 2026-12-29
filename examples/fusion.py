"""Train a small fusion classifier on synthetic feature vectors with PyTorch."""

import torch
from torch import nn
from torch.nn import functional as F


class FusionClassifier(nn.Module):
    """Combine one feature vector per encoder for each image."""

    def __init__(self, widths=(512, 1280, 768, 768), classes=37):
        super().__init__()
        self.widths = widths
        self.head = nn.Sequential(nn.Dropout(0.35), nn.Linear(sum(widths), classes))

    def forward(self, *branches):
        if tuple(x.size(1) for x in branches) != self.widths:
            raise ValueError("Expected one batch of features per encoder")
        features = torch.cat([F.normalize(x, dim=1) for x in branches], dim=1)
        return self.head(features)


def demo():
    torch.manual_seed(7)
    # Small stand-ins for four frozen encoders. Images of the same class
    # share a prototype, with independent noise per observation.
    widths = (16, 32, 24, 24)
    labels = torch.arange(4).repeat(80)
    branches = [torch.randn(4, width)[labels] + 3 * torch.randn(len(labels), width)
                for width in widths]
    train, val = torch.randperm(len(labels)).split([256, 64])
    model = FusionClassifier(widths, classes=4)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.01)
    weights = labels[train].bincount().float().pow(-0.35)
    for epoch in range(10):
        model.train()
        for ids in train[torch.randperm(len(train))].split(32):
            optimizer.zero_grad(set_to_none=True)
            logits = model(*(x[ids] for x in branches))
            loss = F.cross_entropy(logits, labels[ids], weight=weights, label_smoothing=0.02)
            loss.backward()
            optimizer.step()

        model.eval()
        with torch.no_grad():
            scores = model(*(x[val] for x in branches))
            accuracy = (scores.argmax(1) == labels[val]).float().mean()
        print(f"Epoch {epoch + 1:2d} | synthetic validation accuracy {accuracy:.1%}")


if __name__ == "__main__":
    demo()
